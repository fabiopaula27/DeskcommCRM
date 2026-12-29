/**
 * O CICLO MENSAL DOS SERVIÇOS (migration 9141), na rodada da cobrança.
 *
 * Nesta ordem, tudo lido em páginas ordenadas por id (nenhuma linha fica de
 * fora numa instalação grande, e a escolha não muda de um dia para o outro):
 *  1. relê os pagamentos a reconciliar (pendente, ou pago com o efeito por
 *     aplicar). O pago de uma suspensa a reativa (`reconciliarPagamento`);
 *  2. por contratação mensal ativa ou suspensa: `cancelar_no_fim` e o
 *     vencimento chegou → `cancelada`; senão, a partir de 3 dias antes do
 *     vencimento, garante UMA cobrança viva do ciclo com o PREÇO DO SNAPSHOT.
 *     A encerrada (sessão da Stripe expira em 24h; cobrança apagada ou
 *     estornada no Asaas) dá lugar a outra no mesmo vencimento, com chave nova
 *     no provedor. Guardas: a chave `servico:<id>:<vencimento>[:<n>]` e o
 *     unique parcial do ciclo vivo no banco;
 *  3. mensalidade ativa cujo vencimento passou há mais de 7 dias SEM pagamento
 *     pago daquele vencimento → `suspensa` e aviso na Central — pendente,
 *     encerrado ou sem cobrança, tanto faz. Suspender não expulsa ninguém: só
 *     a próxima entrada acima do limite é barrada (trigger de assentos).
 * Cada linha é isolada: a falha de uma vira `falhas` e a rodada segue.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { adaptador as adaptadorPadrao } from "@/lib/cobranca/provedores";
import type { AdaptadorDeCobranca, EstadoDoPagamentoAvulso } from "@/lib/cobranca/provedores/contrato";
import { PROVEDORES_DE_COBRANCA, type ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

import { hojeEmSaoPaulo, somarDias } from "./datas";
import { A_RECONCILIAR, reconciliarPagamento as reconciliarPadrao, type DependenciasDaReconciliacao } from "./reconciliar";
import { COLUNAS_DA_CONTRATACAO, type Contratacao } from "./vocabulario";

export const DIAS_DE_ANTECEDENCIA = 3;
export const DIAS_DE_TOLERANCIA = 7;
const PAGINA = 500;

export interface ResumoDoCiclo {
  cobrancasGeradas: number;
  suspensas: number;
  reativadas: number;
  encerradas: number;
  falhas: number;
}

export interface DependenciasDoCiclo {
  agora?: () => Date;
  adaptadorDe?: (id: ProvedorDeCobranca) => AdaptadorDeCobranca;
  reconciliar?: (admin: SupabaseClient, pagamentoId: string, deps: DependenciasDaReconciliacao) => Promise<EstadoDoPagamentoAvulso>;
  /** Só para teste: o tamanho da página das leituras. */
  tamanhoDaPagina?: number;
}

export function cicloVazio(): ResumoDoCiclo {
  return { cobrancasGeradas: 0, suspensas: 0, reativadas: 0, encerradas: 0, falhas: 0 };
}

type Pagina = PromiseLike<{ data: unknown; error: { code?: string } | null }>;

/** Lê tudo em páginas por id crescente (cursor = último id lido). */
async function lerEmPaginas<T extends { id: string }>(
  rotulo: string,
  tamanho: number,
  consulta: (depoisDe: string | null) => Pagina,
): Promise<T[]> {
  const todas: T[] = [];
  let cursor: string | null = null;
  for (;;) {
    const { data, error } = await consulta(cursor);
    if (error) throw new Error(`servicos: ${rotulo} ilegíveis (${error.code ?? "?"})`);
    const pagina = (data ?? []) as T[];
    todas.push(...pagina);
    if (pagina.length < tamanho) return todas;
    cursor = pagina[pagina.length - 1]!.id;
  }
}

export async function rodarCicloDeServicos(admin: SupabaseClient, deps: DependenciasDoCiclo = {}): Promise<ResumoDoCiclo> {
  const agora = deps.agora ?? (() => new Date());
  const adaptadorDe = deps.adaptadorDe ?? ((id: ProvedorDeCobranca) => adaptadorPadrao(id));
  const reconciliar = deps.reconciliar ?? reconciliarPadrao;
  const tamanho = deps.tamanhoDaPagina ?? PAGINA;
  const hoje = hojeEmSaoPaulo(agora());
  const resumo = cicloVazio();
  const falhou = (contexto: string, id: string, e: unknown) => {
    resumo.falhas += 1;
    logger.error("cobranca.servicos_ciclo_falhou", { contexto, id, erro: e instanceof Error ? e.message : "desconhecido" });
  };

  const mensais = () =>
    lerEmPaginas<Contratacao>("contratações mensais", tamanho, (depoisDe) => {
      let q = admin
        .from("cobranca_servicos_contratacoes")
        .select(COLUNAS_DA_CONTRATACAO)
        .eq("cobranca", "mensal")
        .in("situacao", ["ativa", "suspensa"]);
      if (depoisDe !== null) q = q.gt("id", depoisDe);
      return q.order("id", { ascending: true }).limit(tamanho);
    });

  // 1. Releitura (inclusive o avulso de serviço único de empresa sem
  // assinatura, que não recebe `cobranca.sinal`).
  const antes = await mensais();
  const suspensasAntes = new Set(antes.filter((c) => c.situacao === "suspensa").map((c) => c.id));
  const aReconciliar = await lerEmPaginas<{ id: string; contratacao_id: string }>("pagamentos a reconciliar", tamanho, (depoisDe) => {
    let q = admin.from("cobranca_servicos_pagamentos").select("id, contratacao_id").or(A_RECONCILIAR);
    if (depoisDe !== null) q = q.gt("id", depoisDe);
    return q.order("id", { ascending: true }).limit(tamanho);
  });
  for (const p of aReconciliar) {
    try {
      const estado = await reconciliar(admin, p.id, { agora, adaptadorDe });
      if (estado === "pago" && suspensasAntes.has(p.contratacao_id)) resumo.reativadas += 1;
    } catch (e) {
      falhou("reconciliar", p.id, e);
    }
  }

  // 2. Encerrar quem pediu, e garantir a cobrança viva do ciclo.
  for (const c of await mensais()) {
    try {
      if (c.proximo_vencimento === null) continue;
      if (c.cancelar_no_fim && hoje >= c.proximo_vencimento) {
        const { error: e } = await admin
          .from("cobranca_servicos_contratacoes")
          .update({ situacao: "cancelada" })
          .eq("id", c.id)
          .in("situacao", ["ativa", "suspensa"]);
        if (e) throw new Error(`encerrar (${e.code ?? "?"})`);
        resumo.encerradas += 1;
        continue;
      }
      // Quem pediu para cancelar não recebe a cobrança do mês seguinte.
      if (!c.cancelar_no_fim && hoje >= somarDias(c.proximo_vencimento, -DIAS_DE_ANTECEDENCIA)) {
        if (await gerarCobrancaDoCiclo(admin, c, c.proximo_vencimento, adaptadorDe)) resumo.cobrancasGeradas += 1;
      }
    } catch (e) {
      falhou("contratacao", c.id, e);
    }
  }

  // 3. Suspensão: o vencimento atual passou há mais de 7 dias e não foi pago.
  const limite = somarDias(hoje, -DIAS_DE_TOLERANCIA);
  const vencidas = await lerEmPaginas<Contratacao>("contratações vencidas", tamanho, (depoisDe) => {
    let q = admin
      .from("cobranca_servicos_contratacoes")
      .select(COLUNAS_DA_CONTRATACAO)
      .eq("cobranca", "mensal")
      .eq("situacao", "ativa")
      .eq("cancelar_no_fim", false)
      .lt("proximo_vencimento", limite);
    if (depoisDe !== null) q = q.gt("id", depoisDe);
    return q.order("id", { ascending: true }).limit(tamanho);
  });
  for (const c of vencidas) {
    if (c.proximo_vencimento === null || c.proximo_vencimento >= limite) continue;
    try {
      const { data: pagos, error: erroDosPagos } = await admin
        .from("cobranca_servicos_pagamentos")
        .select("id")
        .eq("contratacao_id", c.id)
        .eq("vencimento", c.proximo_vencimento)
        .eq("situacao", "pago")
        .limit(1);
      if (erroDosPagos) throw new Error(`pagos (${erroDosPagos.code ?? "?"})`);
      if (((pagos ?? []) as unknown[]).length > 0) continue;
      const { data: suspensa, error: e } = await admin
        .from("cobranca_servicos_contratacoes")
        .update({ situacao: "suspensa" })
        .eq("id", c.id)
        .eq("situacao", "ativa")
        .select("id, nome_snapshot");
      if (e) throw new Error(`suspender (${e.code ?? "?"})`);
      const linha = ((suspensa ?? []) as Array<{ id: string; nome_snapshot: string }>)[0];
      if (!linha) continue;
      resumo.suspensas += 1;
      const { error: erroDoAviso } = await admin.from("agent_inbox_items").insert({
        organization_id: c.organization_id,
        kind: "cobranca",
        severity: "warn",
        title: `Serviço suspenso por falta de pagamento: ${linha.nome_snapshot}`,
        body: "A mensalidade deste serviço venceu há mais de 7 dias. Pague em Serviços › Contratar serviços para reativar.",
        ref_kind: "servico_suspenso",
        ref_id: linha.id,
      });
      if (erroDoAviso) logger.warn("cobranca.servico_aviso_nao_aberto", { organization_id: c.organization_id, codigo: erroDoAviso.code ?? null });
    } catch (e) {
      falhou("suspender", c.id, e);
    }
  }
  return resumo;
}

/** true = gerou agora; false = o ciclo já tinha cobrança. Lança na falha do provedor. */
async function gerarCobrancaDoCiclo(
  admin: SupabaseClient,
  c: Contratacao,
  vencimento: string,
  adaptadorDe: (id: ProvedorDeCobranca) => AdaptadorDeCobranca,
): Promise<boolean> {
  const { data, error } = await admin
    .from("cobranca_servicos_pagamentos")
    .select("provedor, cliente_ref, vencimento, situacao")
    .eq("contratacao_id", c.id)
    .order("vencimento", { ascending: false })
    .limit(48);
  if (error) throw new Error(`pagamentos (${error.code ?? "?"})`);
  const anteriores = (data ?? []) as Array<{ provedor: string; cliente_ref: string | null; vencimento: string; situacao: string }>;
  const doCiclo = anteriores.filter((p) => p.vencimento === vencimento);
  if (doCiclo.some((p) => p.situacao !== "encerrado")) return false;
  // Cada cobrança encerrada do ciclo empurra a chave: a do provedor devolveria a morta.
  const tentativa = doCiclo.length;
  const ultimo = anteriores[0];
  const provedor = PROVEDORES_DE_COBRANCA.find((p) => p === ultimo?.provedor);
  if (!ultimo || !provedor || !ultimo.cliente_ref) throw new Error("sem_cliente_no_provedor");

  const cobranca = await adaptadorDe(provedor).iniciarPagamentoAvulso({
    clienteRef: ultimo.cliente_ref,
    orgId: c.organization_id,
    descricao: c.nome_snapshot,
    valorCents: c.preco_cents_snapshot,
    parcelas: 1,
    vencimento,
    chaveIdempotencia: tentativa === 0 ? `servico:${c.id}:${vencimento}` : `servico:${c.id}:${vencimento}:${tentativa}`,
    urlDeVolta: `${(env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "")}/app/settings/servicos?servico=${c.id}`,
    metadados: { contratacao_id: c.id, organization_id: c.organization_id, tipo: "servico" },
  });
  const { error: erroDoInsert } = await admin.from("cobranca_servicos_pagamentos").insert({
    organization_id: c.organization_id,
    contratacao_id: c.id,
    provedor,
    cliente_ref: ultimo.cliente_ref,
    pagamento_ref: cobranca.pagamentoRef,
    url: cobranca.url,
    valor_cents: c.preco_cents_snapshot,
    vencimento,
    situacao: "pendente",
  });
  // 23505: outra rodada gravou o mesmo ciclo (a chave do provedor devolveu a mesma cobrança).
  if (erroDoInsert?.code === "23505") return false;
  if (erroDoInsert) throw new Error(`pagamento (${erroDoInsert.code ?? "?"})`);
  return true;
}
