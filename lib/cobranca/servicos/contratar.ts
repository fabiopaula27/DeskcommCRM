/**
 * CONTRATAR UM SERVIÇO (migration 9141).
 *
 * A org vem de quem chama (sessão), nunca do corpo. O serviço tem de estar
 * VISÍVEL para ela — serviço de outra org responde `not_found`, como se não
 * existisse. Cria a contratação `aguardando_pagamento` com os snapshots (nome,
 * preço, tokens) e a primeira cobrança avulsa no provedor, vencendo hoje
 * (America/Sao_Paulo). Nenhuma assinatura nova no provedor, e a mensalidade do
 * plano não é tocada. O efeito só sai quando a releitura diz "pago"
 * (`reconciliar.ts`).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { provedorDaInstalacao } from "@/lib/cobranca/configuracao";
import { documentoDoPagador, exigeDocumento } from "@/lib/cobranca/documento";
import { emailDoAdminDaEmpresa } from "@/lib/cobranca/emails";
import { adaptador as adaptadorPadrao } from "@/lib/cobranca/provedores";
import type { AdaptadorDeCobranca } from "@/lib/cobranca/provedores/contrato";
import type { ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { logger } from "@/lib/logger";

import { hojeEmSaoPaulo } from "./datas";
import { COLUNAS_DO_SERVICO, type Servico } from "./vocabulario";

export type CodigoDaRecusa =
  | "not_found"
  | "cobranca_nao_configurada"
  | "documento_obrigatorio"
  | "documento_invalido"
  | "empresa_sem_email"
  | "ja_contratado"
  | "parcelas_invalidas";

export type ResultadoDaContratacao =
  | { ok: true; contratacaoId: string; url: string }
  /** `ja_contratado` traz o link da cobrança viva, quando há (a outra aba já abriu). */
  | { ok: false; codigo: "ja_contratado"; url: string | null }
  | { ok: false; codigo: Exclude<CodigoDaRecusa, "ja_contratado"> };

/** O link da cobrança pendente da mensalidade viva deste serviço, se houver. */
async function linkDaViva(admin: SupabaseClient, orgId: string, servicoId: string): Promise<string | null> {
  const { data: viva } = await admin
    .from("cobranca_servicos_contratacoes")
    .select("id")
    .eq("organization_id", orgId)
    .eq("servico_id", servicoId)
    .eq("cobranca", "mensal")
    .in("situacao", ["aguardando_pagamento", "ativa", "suspensa"])
    .limit(1)
    .maybeSingle();
  const id = (viva as { id: string } | null)?.id;
  if (!id) return null;
  const { data: pg } = await admin
    .from("cobranca_servicos_pagamentos")
    .select("url")
    .eq("contratacao_id", id)
    .eq("situacao", "pendente")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (pg as { url: string | null } | null)?.url ?? null;
}

export interface DependenciasDaContratacao {
  adaptadorDe?: (id: ProvedorDeCobranca) => AdaptadorDeCobranca;
  provedor?: () => Promise<ProvedorDeCobranca | null>;
  emailDoAdmin?: (admin: SupabaseClient, orgId: string) => Promise<string | null>;
  agora?: () => Date;
}

/** O serviço, se visível para a org: não arquivado e para todas ou para ela. */
async function servicoVisivel(admin: SupabaseClient, orgId: string, servicoId: string): Promise<Servico | null> {
  const { data, error } = await admin
    .from("cobranca_servicos")
    .select(COLUNAS_DO_SERVICO)
    .eq("id", servicoId)
    .is("arquivado_em", null)
    .maybeSingle();
  if (error) throw new Error(`servicos: serviço ilegível (${error.code ?? "?"})`);
  const s = data as Servico | null;
  if (!s || s.arquivado_em !== null) return null;
  if (s.organizacao_alvo !== null && s.organizacao_alvo !== orgId) return null;
  return s;
}

export async function contratarServico(
  admin: SupabaseClient,
  p: {
    orgId: string;
    servicoId: string;
    parcelas: number;
    /** CPF/CNPJ cru, com ou sem máscara. Vai ao provedor e NÃO é guardado. */
    documento: string | null;
    ator: string;
    urlDeVolta: string;
    chaveIdempotencia: string;
  },
  deps: DependenciasDaContratacao = {},
): Promise<ResultadoDaContratacao> {
  const adaptadorDe = deps.adaptadorDe ?? ((id: ProvedorDeCobranca) => adaptadorPadrao(id));
  const agora = deps.agora ?? (() => new Date());

  const servico = await servicoVisivel(admin, p.orgId, p.servicoId);
  if (!servico) return { ok: false, codigo: "not_found" };
  if (!Number.isInteger(p.parcelas) || p.parcelas < 1 || p.parcelas > servico.parcelas_max) {
    return { ok: false, codigo: "parcelas_invalidas" };
  }

  const provedor = await (deps.provedor ?? provedorDaInstalacao)();
  if (!provedor) return { ok: false, codigo: "cobranca_nao_configurada" };
  // A Stripe cobra à vista: o pedido de parcelas vira 1 sem incomodar o cliente.
  const parcelas = provedor === "stripe" ? 1 : p.parcelas;

  if (servico.cobranca === "mensal") {
    const { count, error } = await admin
      .from("cobranca_servicos_contratacoes")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", p.orgId)
      .eq("servico_id", servico.id)
      .in("situacao", ["aguardando_pagamento", "ativa", "suspensa"]);
    if (error) throw new Error(`servicos: contratações ilegíveis (${error.code ?? "?"})`);
    if ((count ?? 0) > 0) return { ok: false, codigo: "ja_contratado", url: await linkDaViva(admin, p.orgId, servico.id) };
  }

  // O cliente no provedor: o da assinatura, se for do MESMO provedor; senão garantir.
  const { data: assinatura, error: erroDaAssinatura } = await admin
    .from("cobranca_assinaturas")
    .select("provedor, provedor_cliente_id")
    .eq("organization_id", p.orgId)
    .maybeSingle();
  if (erroDaAssinatura) throw new Error(`servicos: assinatura ilegível (${erroDaAssinatura.code ?? "?"})`);
  const lida = assinatura as { provedor: string | null; provedor_cliente_id: string | null } | null;
  const clienteExistente = lida?.provedor === provedor ? lida.provedor_cliente_id : null;

  const documento = p.documento === null || p.documento.trim() === "" ? null : documentoDoPagador(p.documento);
  if (p.documento !== null && p.documento.trim() !== "" && documento === null) return { ok: false, codigo: "documento_invalido" };
  if (exigeDocumento(provedor, clienteExistente !== null) && documento === null) return { ok: false, codigo: "documento_obrigatorio" };

  const ad = adaptadorDe(provedor);
  let clienteRef = clienteExistente;
  if (clienteRef === null) {
    const email = await (deps.emailDoAdmin ?? emailDoAdminDaEmpresa)(admin, p.orgId);
    if (email === null) return { ok: false, codigo: "empresa_sem_email" };
    const { data: org } = await admin.from("organizations").select("legal_name, display_name").eq("id", p.orgId).maybeSingle();
    const nomes = org as { legal_name: string | null; display_name: string } | null;
    clienteRef = await ad.garantirCliente({
      id: p.orgId,
      nome: nomes?.legal_name || nomes?.display_name || p.orgId,
      email,
      documento,
    });
  }

  const { data: criada, error: erroDaCriacao } = await admin
    .from("cobranca_servicos_contratacoes")
    .insert({
      organization_id: p.orgId,
      servico_id: servico.id,
      situacao: "aguardando_pagamento",
      cobranca: servico.cobranca,
      efeito: servico.efeito,
      nome_snapshot: servico.nome,
      preco_cents_snapshot: servico.preco_cents,
      tokens_snapshot: servico.tokens_quantidade,
      parcelas,
      criado_por: p.ator,
    })
    .select("id")
    .single();
  // Duas abas ao mesmo tempo: o unique da mensalidade viva decide quem fica.
  if (erroDaCriacao?.code === "23505" && servico.cobranca === "mensal") {
    return { ok: false, codigo: "ja_contratado", url: await linkDaViva(admin, p.orgId, servico.id) };
  }
  if (erroDaCriacao || !criada) throw new Error(`servicos: contratação não criada (${erroDaCriacao?.code ?? "?"})`);
  const contratacaoId = (criada as { id: string }).id;
  const vencimento = hojeEmSaoPaulo(agora());

  let criadaNoProvedor: string | null = null;
  try {
    const volta = new URL(p.urlDeVolta);
    volta.searchParams.set("servico", contratacaoId);
    const cobranca = await ad.iniciarPagamentoAvulso({
      clienteRef,
      orgId: p.orgId,
      descricao: servico.nome,
      valorCents: servico.preco_cents,
      parcelas,
      vencimento,
      chaveIdempotencia: `servico:${p.chaveIdempotencia}`,
      urlDeVolta: volta.toString(),
      metadados: { contratacao_id: contratacaoId, organization_id: p.orgId, tipo: "servico" },
    });
    criadaNoProvedor = cobranca.pagamentoRef;
    const { error: erroDoPagamento } = await admin.from("cobranca_servicos_pagamentos").insert({
      organization_id: p.orgId,
      contratacao_id: contratacaoId,
      provedor,
      cliente_ref: clienteRef,
      pagamento_ref: cobranca.pagamentoRef,
      url: cobranca.url,
      valor_cents: servico.preco_cents,
      vencimento,
      situacao: "pendente",
    });
    if (erroDoPagamento) throw new Error(`servicos: pagamento não gravado (${erroDoPagamento.code ?? "?"})`);
    return { ok: true, contratacaoId, url: cobranca.url };
  } catch (e) {
    // A cobrança existe no provedor mas não no banco: sem a linha, um pagamento
    // nela nunca seria reconciliado. Expira lá antes de apagar aqui.
    if (criadaNoProvedor !== null) {
      try {
        await ad.expirarSessao(criadaNoProvedor);
      } catch (erroAoExpirar) {
        logger.error("cobranca.servico_cobranca_orfa", {
          organization_id: p.orgId,
          contratacao_id: contratacaoId,
          pagamento_ref: criadaNoProvedor,
          erro: erroAoExpirar instanceof Error ? erroAoExpirar.name : "desconhecido",
        });
      }
    }
    // Sem cobrança não há contratação: a linha sai (nada foi pago nem prometido).
    const { error } = await admin.from("cobranca_servicos_contratacoes").delete().eq("id", contratacaoId);
    if (error) logger.error("cobranca.servico_contratacao_orfa", { organization_id: p.orgId, contratacao_id: contratacaoId, codigo: error.code ?? null });
    throw e;
  }
}
