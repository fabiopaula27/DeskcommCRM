/**
 * RECONCILIAR O PAGAMENTO DE UM SERVIÇO (migration 9141).
 *
 * O estado do pagamento vem SÓ da releitura no provedor (`lerPagamentoAvulso`):
 * o webhook (`cobranca.sinal`), a volta do cliente (sincronizar) e a rodada
 * diária só acordam esta leitura. O efeito (tokens, assento, entrega manual) é
 * aplicado UMA vez por pagamento, por `fn_aplicar_efeito_do_servico`: trava a
 * linha, confere `efeito_aplicado_em`, credita (único por pagamento) e avança a
 * contratação na mesma transação.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { adaptador as adaptadorPadrao } from "@/lib/cobranca/provedores";
import type { AdaptadorDeCobranca, EstadoDoPagamentoAvulso } from "@/lib/cobranca/provedores/contrato";
import { PROVEDORES_DE_COBRANCA, type ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { logger } from "@/lib/logger";

import { COLUNAS_DA_CONTRATACAO, COLUNAS_DO_PAGAMENTO, type Contratacao, type PagamentoDeServico } from "./vocabulario";

export interface DependenciasDaReconciliacao {
  adaptadorDe?: (id: ProvedorDeCobranca) => AdaptadorDeCobranca;
  agora?: () => Date;
}

async function lerPagamento(admin: SupabaseClient, id: string): Promise<PagamentoDeServico | null> {
  const { data, error } = await admin.from("cobranca_servicos_pagamentos").select(COLUNAS_DO_PAGAMENTO).eq("id", id).maybeSingle();
  if (error) throw new Error(`servicos: pagamento ilegível (${error.code ?? "?"})`);
  return data as PagamentoDeServico | null;
}

async function lerContratacao(admin: SupabaseClient, id: string): Promise<(Contratacao & { criado_por?: string | null }) | null> {
  const { data, error } = await admin
    .from("cobranca_servicos_contratacoes")
    .select(`${COLUNAS_DA_CONTRATACAO}, criado_por`)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`servicos: contratação ilegível (${error.code ?? "?"})`);
  return data as (Contratacao & { criado_por?: string | null }) | null;
}

export async function reconciliarPagamento(
  admin: SupabaseClient,
  pagamentoId: string,
  deps: DependenciasDaReconciliacao = {},
): Promise<EstadoDoPagamentoAvulso> {
  const adaptadorDe = deps.adaptadorDe ?? ((id: ProvedorDeCobranca) => adaptadorPadrao(id));
  const pagamento = await lerPagamento(admin, pagamentoId);
  if (!pagamento) throw new Error("servicos: pagamento inexistente");
  if (pagamento.situacao === "encerrado") return "encerrado";
  if (pagamento.situacao === "pago" && pagamento.efeito_aplicado_em !== null) return "pago";

  const provedor = PROVEDORES_DE_COBRANCA.find((p) => p === pagamento.provedor);
  if (!provedor) throw new Error("servicos: provedor desconhecido no pagamento");
  // Já confirmado como pago e com o efeito por aplicar: o dinheiro entrou, não
  // há o que perguntar ao provedor.
  const estado = pagamento.situacao === "pago" ? "pago" : await adaptadorDe(provedor).lerPagamentoAvulso(pagamento.pagamento_ref);

  if (estado === "pendente") return "pendente";

  if (estado === "encerrado") {
    await admin
      .from("cobranca_servicos_pagamentos")
      .update({ situacao: "encerrado" })
      .eq("id", pagamento.id)
      .eq("situacao", "pendente");
    // Só a 1ª cobrança morta cancela: a contratação nunca começou. Numa
    // mensalidade ativa, quem decide é o ciclo (cobra de novo o mesmo
    // vencimento e, passada a tolerância, suspende).
    const c = await lerContratacao(admin, pagamento.contratacao_id);
    if (c?.situacao === "aguardando_pagamento") {
      await admin
        .from("cobranca_servicos_contratacoes")
        .update({ situacao: "cancelada" })
        .eq("id", c.id)
        .eq("situacao", "aguardando_pagamento");
    }
    return "encerrado";
  }

  // Pago. Guarda + crédito + avanço da contratação numa transação só
  // (`fn_aplicar_efeito_do_servico`, linha travada): ou tudo, ou nada — uma
  // falha deixa o pagamento sem efeito, e a próxima releitura tenta de novo.
  const { data: desfecho, error } = await admin.rpc("fn_aplicar_efeito_do_servico", { p_pagamento: pagamento.id });
  if (error) throw new Error(`servicos: efeito não aplicado (${error.code ?? "?"})`);
  if (desfecho !== "aplicado") return "pago";

  const contratacao = await lerContratacao(admin, pagamento.contratacao_id);
  if (contratacao?.efeito === "outro") await avisarEntrega(admin, contratacao);
  void audit({
    action: "cobranca.servico_pago",
    actorUserId: null,
    bypassedRls: true,
    organizationId: pagamento.organization_id,
    resourceType: "cobranca_servico_contratacao",
    resourceId: pagamento.contratacao_id,
    metadata: { pagamento_id: pagamento.id, provedor, valor_cents: pagamento.valor_cents, efeito: contratacao?.efeito ?? null, vencimento: pagamento.vencimento },
  });
  return "pago";
}

/**
 * `outro`: aviso na Central da empresa (a linha "a entregar" do painel é
 * `entregue_em null`). O aviso é informação: a falha não desfaz o pagamento.
 */
async function avisarEntrega(admin: SupabaseClient, contratacao: Contratacao): Promise<void> {
  const { error } = await admin.from("agent_inbox_items").insert({
    organization_id: contratacao.organization_id,
    kind: "cobranca",
    severity: "info",
    title: `Serviço contratado: ${contratacao.nome_snapshot}`,
    body: "O pagamento foi confirmado. O seu fornecedor vai entrar em contato para fazer a entrega.",
    ref_kind: "servico_contratado",
    ref_id: contratacao.id,
  });
  if (error) logger.warn("cobranca.servico_aviso_nao_aberto", { organization_id: contratacao.organization_id, codigo: error.code ?? null });
}

/** O que a releitura alcança: pendente, ou pago com o efeito ainda por aplicar. */
export const A_RECONCILIAR = "situacao.eq.pendente,and(situacao.eq.pago,efeito_aplicado_em.is.null)";

/** Relê os pagamentos a reconciliar da empresa. Falha de um não interrompe os outros. */
export async function reconciliarPagamentosDaOrg(
  admin: SupabaseClient,
  orgId: string,
  deps: DependenciasDaReconciliacao = {},
): Promise<number> {
  const { data, error } = await admin
    .from("cobranca_servicos_pagamentos")
    .select("id")
    .eq("organization_id", orgId)
    .or(A_RECONCILIAR)
    .limit(100);
  if (error) throw new Error(`servicos: pagamentos pendentes ilegíveis (${error.code ?? "?"})`);
  let mudaram = 0;
  for (const { id } of (data ?? []) as Array<{ id: string }>) {
    try {
      if ((await reconciliarPagamento(admin, id, deps)) !== "pendente") mudaram += 1;
    } catch (e) {
      logger.warn("cobranca.servico_reconciliacao_falhou", {
        organization_id: orgId,
        pagamento_id: id,
        erro: e instanceof Error ? e.name : "desconhecido",
      });
    }
  }
  return mudaram;
}

/**
 * Cancelar. Ainda sem pagamento: cancela na hora. Mensal ativa/suspensa: vale
 * até `proximo_vencimento` (`cancelar_no_fim`), e a rodada encerra. `orgId`
 * null = o painel do revendedor (sem filtro de empresa).
 */
export async function cancelarContratacao(
  admin: SupabaseClient,
  p: { contratacaoId: string; orgId: string | null },
  deps: Pick<DependenciasDaReconciliacao, "adaptadorDe"> = {},
): Promise<"ok" | "not_found" | "nao_cancelavel"> {
  let q = admin.from("cobranca_servicos_contratacoes").select(COLUNAS_DA_CONTRATACAO).eq("id", p.contratacaoId);
  if (p.orgId !== null) q = q.eq("organization_id", p.orgId);
  const { data, error } = await q.maybeSingle();
  if (error) throw new Error(`servicos: contratação ilegível (${error.code ?? "?"})`);
  const c = data as Contratacao | null;
  if (!c) return "not_found";

  if (c.situacao === "aguardando_pagamento") {
    const { data: feito, error: e } = await admin
      .from("cobranca_servicos_contratacoes")
      .update({ situacao: "cancelada" })
      .eq("id", c.id)
      .eq("situacao", "aguardando_pagamento")
      .select("id");
    if (e) throw new Error(`servicos: cancelamento falhou (${e.code ?? "?"})`);
    if (((feito ?? []) as unknown[]).length === 0) return "nao_cancelavel";
    await expirarCobrancasPendentes(admin, c, deps.adaptadorDe ?? ((id: ProvedorDeCobranca) => adaptadorPadrao(id)));
    return "ok";
  }
  if (c.cobranca === "mensal" && (c.situacao === "ativa" || c.situacao === "suspensa") && !c.cancelar_no_fim) {
    const { error: e } = await admin.from("cobranca_servicos_contratacoes").update({ cancelar_no_fim: true }).eq("id", c.id);
    if (e) throw new Error(`servicos: cancelamento falhou (${e.code ?? "?"})`);
    return "ok";
  }
  return "nao_cancelavel";
}

/**
 * Cancelou antes de pagar: o link no provedor deixa de aceitar pagamento (e o
 * Asaas para de mandar lembrete). Melhor esforço — a falha fica no log, e um
 * pagamento que ainda assim entre é reconciliado como antes.
 */
async function expirarCobrancasPendentes(
  admin: SupabaseClient,
  c: Contratacao,
  adaptadorDe: (id: ProvedorDeCobranca) => AdaptadorDeCobranca,
): Promise<void> {
  const { data, error } = await admin
    .from("cobranca_servicos_pagamentos")
    .select("id, provedor, pagamento_ref")
    .eq("contratacao_id", c.id)
    .eq("situacao", "pendente");
  if (error) {
    logger.warn("cobranca.servico_expirar_falhou", { organization_id: c.organization_id, contratacao_id: c.id, codigo: error.code ?? null });
    return;
  }
  for (const pg of (data ?? []) as Array<{ id: string; provedor: string; pagamento_ref: string }>) {
    const provedor = PROVEDORES_DE_COBRANCA.find((x) => x === pg.provedor);
    try {
      if (provedor) await adaptadorDe(provedor).expirarSessao(pg.pagamento_ref);
      await admin.from("cobranca_servicos_pagamentos").update({ situacao: "encerrado" }).eq("id", pg.id).eq("situacao", "pendente");
    } catch (e) {
      logger.warn("cobranca.servico_expirar_falhou", {
        organization_id: c.organization_id,
        contratacao_id: c.id,
        erro: e instanceof Error ? e.name : "desconhecido",
      });
    }
  }
}
