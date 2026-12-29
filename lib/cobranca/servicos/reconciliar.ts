/**
 * RECONCILIAR O PAGAMENTO DE UM SERVIÇO (migration 9141).
 *
 * O estado do pagamento vem SÓ da releitura no provedor (`lerPagamentoAvulso`):
 * o webhook (`cobranca.sinal`), a volta do cliente (sincronizar) e a rodada
 * diária só acordam esta leitura. O efeito (tokens, assento, entrega manual) é
 * aplicado UMA vez por pagamento, e quem garante é a guarda atômica
 * `update ... set efeito_aplicado_em = now() where efeito_aplicado_em is null`:
 * duas reconciliações concorrentes leem "pago", mas só uma ganha a linha.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { adaptador as adaptadorPadrao } from "@/lib/cobranca/provedores";
import type { AdaptadorDeCobranca, EstadoDoPagamentoAvulso } from "@/lib/cobranca/provedores/contrato";
import { PROVEDORES_DE_COBRANCA, type ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { logger } from "@/lib/logger";

import { somarMeses } from "./datas";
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
  const agora = deps.agora ?? (() => new Date());
  const pagamento = await lerPagamento(admin, pagamentoId);
  if (!pagamento) throw new Error("servicos: pagamento inexistente");
  if (pagamento.situacao === "encerrado") return "encerrado";
  if (pagamento.situacao === "pago" && pagamento.efeito_aplicado_em !== null) return "pago";

  const provedor = PROVEDORES_DE_COBRANCA.find((p) => p === pagamento.provedor);
  if (!provedor) throw new Error("servicos: provedor desconhecido no pagamento");
  const estado = await adaptadorDe(provedor).lerPagamentoAvulso(pagamento.pagamento_ref);

  if (estado === "pendente") return "pendente";

  if (estado === "encerrado") {
    await admin
      .from("cobranca_servicos_pagamentos")
      .update({ situacao: "encerrado" })
      .eq("id", pagamento.id)
      .eq("situacao", "pendente");
    // A 1ª cobrança morreu sem pagar: a contratação nunca começou.
    await admin
      .from("cobranca_servicos_contratacoes")
      .update({ situacao: "cancelada" })
      .eq("id", pagamento.contratacao_id)
      .eq("situacao", "aguardando_pagamento");
    return "encerrado";
  }

  // Pago. A guarda: só quem vira `efeito_aplicado_em` de null para agora aplica.
  const { data: ganhou, error: erroDaGuarda } = await admin
    .from("cobranca_servicos_pagamentos")
    .update({ situacao: "pago", efeito_aplicado_em: agora().toISOString() })
    .eq("id", pagamento.id)
    .is("efeito_aplicado_em", null)
    .select("id");
  if (erroDaGuarda) throw new Error(`servicos: guarda do efeito falhou (${erroDaGuarda.code ?? "?"})`);
  if (((ganhou ?? []) as unknown[]).length === 0) return "pago";

  try {
    const contratacao = await lerContratacao(admin, pagamento.contratacao_id);
    if (!contratacao) throw new Error("servicos: contratação inexistente");
    await aplicarEfeito(admin, contratacao);
    await avancarContratacao(admin, contratacao, pagamento);
    void audit({
      action: "cobranca.servico_pago",
      actorUserId: null,
      bypassedRls: true,
      organizationId: pagamento.organization_id,
      resourceType: "cobranca_servico_contratacao",
      resourceId: contratacao.id,
      metadata: { pagamento_id: pagamento.id, provedor, valor_cents: pagamento.valor_cents, efeito: contratacao.efeito, vencimento: pagamento.vencimento },
    });
  } catch (e) {
    // O efeito não saiu: devolve a guarda para a próxima reconciliação tentar de novo.
    await admin.from("cobranca_servicos_pagamentos").update({ efeito_aplicado_em: null }).eq("id", pagamento.id);
    throw e;
  }
  return "pago";
}

/**
 * O efeito de UM pagamento confirmado. `tokens`: um crédito no livro (a cada
 * ciclo pago, no mensal). `usuario_adicional`: nada além da situação ativa —
 * `fn_limite_do_plano` soma a vaga. `outro`: aviso na Central da empresa e a
 * linha "a entregar" no painel (entregue_em null).
 */
export async function aplicarEfeito(admin: SupabaseClient, contratacao: Contratacao & { criado_por?: string | null }): Promise<void> {
  if (contratacao.efeito === "tokens") {
    if (contratacao.tokens_snapshot === null || contratacao.tokens_snapshot <= 0) throw new Error("servicos: contratação de tokens sem quantidade");
    const { error } = await admin.from("cobranca_tokens_extras").insert({
      organization_id: contratacao.organization_id,
      quantidade: contratacao.tokens_snapshot,
      origem: "servico",
      motivo: `servico:${contratacao.id}`,
      criado_por: contratacao.criado_por ?? null,
    });
    if (error) throw new Error(`servicos: crédito de tokens falhou (${error.code ?? "?"})`);
    return;
  }
  if (contratacao.efeito === "outro") {
    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: contratacao.organization_id,
      kind: "cobranca",
      severity: "info",
      title: `Serviço contratado: ${contratacao.nome_snapshot}`,
      body: "O pagamento foi confirmado. O seu fornecedor vai entrar em contato para fazer a entrega.",
      ref_kind: "servico_contratado",
      ref_id: contratacao.id,
    });
    // O aviso é informação: a falha não desfaz o pagamento (a linha "a entregar" do painel segue).
    if (error) logger.warn("cobranca.servico_aviso_nao_aberto", { organization_id: contratacao.organization_id, codigo: error.code ?? null });
  }
}

async function avancarContratacao(admin: SupabaseClient, c: Contratacao, pagamento: PagamentoDeServico): Promise<void> {
  let patch: Record<string, unknown>;
  if (c.cobranca === "mensal") {
    patch = { situacao: "ativa", proximo_vencimento: somarMeses(pagamento.vencimento, 1) };
    // Cancelada antes de pagar e paga depois: vale o mês pago, e acaba nele.
    if (c.situacao === "cancelada") patch.cancelar_no_fim = true;
  } else {
    // Único: usuário adicional é vaga permanente; tokens/outro terminam aqui.
    patch = { situacao: c.efeito === "usuario_adicional" ? "ativa" : "concluida" };
  }
  const { error } = await admin.from("cobranca_servicos_contratacoes").update(patch).eq("id", c.id);
  if (error) throw new Error(`servicos: contratação não avançou (${error.code ?? "?"})`);
}

/** Relê todos os pagamentos pendentes da empresa. Falha de um não interrompe os outros. */
export async function reconciliarPagamentosDaOrg(
  admin: SupabaseClient,
  orgId: string,
  deps: DependenciasDaReconciliacao = {},
): Promise<number> {
  const { data, error } = await admin
    .from("cobranca_servicos_pagamentos")
    .select("id")
    .eq("organization_id", orgId)
    .eq("situacao", "pendente")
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
    return ((feito ?? []) as unknown[]).length > 0 ? "ok" : "nao_cancelavel";
  }
  if (c.cobranca === "mensal" && (c.situacao === "ativa" || c.situacao === "suspensa") && !c.cancelar_no_fim) {
    const { error: e } = await admin.from("cobranca_servicos_contratacoes").update({ cancelar_no_fim: true }).eq("id", c.id);
    if (e) throw new Error(`servicos: cancelamento falhou (${e.code ?? "?"})`);
    return "ok";
  }
  return "nao_cancelavel";
}
