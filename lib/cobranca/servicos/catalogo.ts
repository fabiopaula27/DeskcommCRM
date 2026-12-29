/**
 * CATÁLOGO DO MENU SERVIÇOS (migration 9141).
 *
 * O painel do revendedor cria, edita e arquiva; o cliente lê só o que está
 * visível para a organização dele. Tudo pelo cliente de serviço: quem chama já
 * resolveu a autoridade (platform admin no painel; org da sessão no cliente).
 * Arquivar é lógico e não cancela contratação nenhuma.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  COLUNAS_DA_CONTRATACAO,
  COLUNAS_DO_SERVICO,
  type Contratacao,
  type EdicaoDoServico,
  type EntradaDoServico,
  type Servico,
} from "./vocabulario";

export async function listarServicosDoPainel(
  admin: SupabaseClient,
  opts: { incluirArquivados: boolean },
): Promise<Servico[]> {
  let q = admin.from("cobranca_servicos").select(COLUNAS_DO_SERVICO);
  if (!opts.incluirArquivados) q = q.is("arquivado_em", null);
  const { data, error } = await q.order("created_at", { ascending: false });
  if (error) throw new Error(`servicos: leitura falhou (${error.code ?? "?"})`);
  return (data ?? []) as Servico[];
}

export async function criarServico(admin: SupabaseClient, entrada: EntradaDoServico, ator: string): Promise<Servico> {
  const { data, error } = await admin
    .from("cobranca_servicos")
    .insert({ ...entrada, criado_por: ator })
    .select(COLUNAS_DO_SERVICO)
    .single();
  if (error || !data) throw new Error(`servicos: criação falhou (${error?.code ?? "?"})`);
  return data as Servico;
}

export type ResultadoDaEdicao =
  | { ok: true; servico: Servico }
  | { ok: false; codigo: "not_found" | "servico_com_contratacoes" | "invalido" };

/**
 * Edição parcial. `efeito` e `cobranca` travam depois da 1ª contratação (as
 * contratações guardam snapshot, mas o significado do serviço não pode virar
 * outro). A coerência final (tokens exige quantidade; mensal = 1 parcela) é
 * conferida sobre a linha resultante.
 */
export async function editarServico(admin: SupabaseClient, id: string, entrada: EdicaoDoServico): Promise<ResultadoDaEdicao> {
  const { data: lido, error: erroDeLeitura } = await admin
    .from("cobranca_servicos")
    .select(COLUNAS_DO_SERVICO)
    .eq("id", id)
    .maybeSingle();
  if (erroDeLeitura) throw new Error(`servicos: leitura falhou (${erroDeLeitura.code ?? "?"})`);
  const atual = lido as Servico | null;
  if (!atual) return { ok: false, codigo: "not_found" };

  const mudaONucleo =
    (entrada.efeito !== undefined && entrada.efeito !== atual.efeito) ||
    (entrada.cobranca !== undefined && entrada.cobranca !== atual.cobranca);
  if (mudaONucleo) {
    const { count, error } = await admin
      .from("cobranca_servicos_contratacoes")
      .select("id", { count: "exact", head: true })
      .eq("servico_id", id);
    if (error) throw new Error(`servicos: contagem falhou (${error.code ?? "?"})`);
    if ((count ?? 0) > 0) return { ok: false, codigo: "servico_com_contratacoes" };
  }

  const efeito = entrada.efeito ?? atual.efeito;
  const cobranca = entrada.cobranca ?? atual.cobranca;
  const tokens = efeito === "tokens" ? (entrada.tokens_quantidade !== undefined ? entrada.tokens_quantidade : atual.tokens_quantidade) : null;
  if (efeito === "tokens" && (tokens === null || tokens === undefined)) return { ok: false, codigo: "invalido" };
  const patch: Record<string, unknown> = {
    ...entrada,
    tokens_quantidade: tokens ?? null,
    parcelas_max: cobranca === "mensal" ? 1 : (entrada.parcelas_max ?? atual.parcelas_max),
  };
  if (entrada.descricao !== undefined) patch.descricao = entrada.descricao ? entrada.descricao : null;

  const { data, error } = await admin
    .from("cobranca_servicos")
    .update(patch)
    .eq("id", id)
    .select(COLUNAS_DO_SERVICO)
    .maybeSingle();
  if (error) throw new Error(`servicos: edição falhou (${error.code ?? "?"})`);
  if (!data) return { ok: false, codigo: "not_found" };
  return { ok: true, servico: data as Servico };
}

/** Soft delete. false = não existe (ou já estava arquivado). */
export async function arquivarServico(admin: SupabaseClient, id: string): Promise<boolean> {
  const { data, error } = await admin
    .from("cobranca_servicos")
    .update({ arquivado_em: new Date().toISOString() })
    .eq("id", id)
    .is("arquivado_em", null)
    .select("id");
  if (error) throw new Error(`servicos: arquivamento falhou (${error.code ?? "?"})`);
  return ((data ?? []) as unknown[]).length > 0;
}

/** O catálogo do cliente: não arquivado e para todos ou para esta org. */
export async function listarServicosVisiveis(admin: SupabaseClient, orgId: string): Promise<Servico[]> {
  const { data, error } = await admin
    .from("cobranca_servicos")
    .select(COLUNAS_DO_SERVICO)
    .is("arquivado_em", null)
    .or(`organizacao_alvo.is.null,organizacao_alvo.eq.${orgId}`)
    .order("nome");
  if (error) throw new Error(`servicos: leitura falhou (${error.code ?? "?"})`);
  return ((data ?? []) as Servico[]).filter((s) => s.arquivado_em === null && (s.organizacao_alvo === null || s.organizacao_alvo === orgId));
}

export type ContratacaoDoPainel = Contratacao & { organizacao_nome: string };

const POR_PAGINA = 100;

function cursorDe(v: string | null | undefined): string | null {
  if (!v) return null;
  try {
    const lido = Buffer.from(v, "base64url").toString("utf8");
    return Number.isNaN(Date.parse(lido)) ? null : lido;
  } catch {
    return null;
  }
}

/** As contratações de todas as empresas, mais novas primeiro, com o nome da empresa. */
export async function listarContratacoesDoPainel(
  admin: SupabaseClient,
  filtro: { situacao?: string; cursor?: string },
): Promise<{ itens: ContratacaoDoPainel[]; cursor: string | null }> {
  let q = admin.from("cobranca_servicos_contratacoes").select(`${COLUNAS_DA_CONTRATACAO}, organizations(display_name)`);
  if (filtro.situacao) q = q.eq("situacao", filtro.situacao);
  const antesDe = cursorDe(filtro.cursor);
  if (antesDe) q = q.lt("created_at", antesDe);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(POR_PAGINA + 1);
  if (error) throw new Error(`servicos: leitura das contratações falhou (${error.code ?? "?"})`);
  const linhas = (data ?? []) as unknown as Array<Contratacao & { organizations: { display_name: string } | null }>;
  const pagina = linhas.slice(0, POR_PAGINA);
  const itens = pagina.map(({ organizations, ...c }) => ({ ...c, organizacao_nome: organizations?.display_name ?? "—" }));
  const ultima = pagina[pagina.length - 1];
  const cursor = linhas.length > POR_PAGINA && ultima ? Buffer.from(ultima.created_at, "utf8").toString("base64url") : null;
  return { itens, cursor };
}
