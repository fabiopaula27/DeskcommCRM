/**
 * O CICLO MENSAL DOS SERVIÇOS (migration 9141), na rodada da cobrança.
 *
 * Por contratação mensal ativa ou suspensa, nesta ordem:
 *  1. `cancelar_no_fim` e o vencimento chegou → `cancelada` (sem cobrança nova);
 *  2. a partir de 3 dias antes do vencimento, gera a cobrança do ciclo com o
 *     PREÇO DO SNAPSHOT (serviço arquivado ou com preço novo não muda quem já
 *     contratou). Duas guardas: a chave `servico:<id>:<vencimento>` no provedor
 *     e o `unique (contratacao_id, vencimento)` no banco;
 * Depois, para a instalação inteira:
 *  3. relê os pagamentos pendentes (o pago de uma suspensa a reativa, em
 *     `reconciliarPagamento`; aqui só se conta);
 *  4. pendente há mais de 7 dias do vencimento → contratação `suspensa` e
 *     aviso na Central. Suspender não expulsa ninguém: só a próxima entrada
 *     acima do limite é barrada (trigger de assentos).
 * Cada contratação é isolada: a falha de uma vira `falhas` e a rodada segue.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { adaptador as adaptadorPadrao } from "@/lib/cobranca/provedores";
import type { AdaptadorDeCobranca, EstadoDoPagamentoAvulso } from "@/lib/cobranca/provedores/contrato";
import { PROVEDORES_DE_COBRANCA, type ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

import { hojeEmSaoPaulo, somarDias } from "./datas";
import { reconciliarPagamento as reconciliarPadrao, type DependenciasDaReconciliacao } from "./reconciliar";
import { COLUNAS_DA_CONTRATACAO, type Contratacao } from "./vocabulario";

export const DIAS_DE_ANTECEDENCIA = 3;
export const DIAS_DE_TOLERANCIA = 7;
const LIMITE = 1000;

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
}

export function cicloVazio(): ResumoDoCiclo {
  return { cobrancasGeradas: 0, suspensas: 0, reativadas: 0, encerradas: 0, falhas: 0 };
}

export async function rodarCicloDeServicos(admin: SupabaseClient, deps: DependenciasDoCiclo = {}): Promise<ResumoDoCiclo> {
  const agora = deps.agora ?? (() => new Date());
  const adaptadorDe = deps.adaptadorDe ?? ((id: ProvedorDeCobranca) => adaptadorPadrao(id));
  const reconciliar = deps.reconciliar ?? reconciliarPadrao;
  const hoje = hojeEmSaoPaulo(agora());
  const resumo = cicloVazio();
  const falhou = (contexto: string, id: string, e: unknown) => {
    resumo.falhas += 1;
    logger.error("cobranca.servicos_ciclo_falhou", { contexto, id, erro: e instanceof Error ? e.message : "desconhecido" });
  };

  const { data, error } = await admin
    .from("cobranca_servicos_contratacoes")
    .select(COLUNAS_DA_CONTRATACAO)
    .eq("cobranca", "mensal")
    .in("situacao", ["ativa", "suspensa"])
    .limit(LIMITE);
  if (error) throw new Error(`servicos: contratações mensais ilegíveis (${error.code ?? "?"})`);

  for (const c of (data ?? []) as Contratacao[]) {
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

  // 3. Releitura de TODO pagamento pendente (inclusive o avulso de serviço único
  // de empresa sem assinatura, que não recebe `cobranca.sinal`).
  const { data: pendentes, error: erroDosPendentes } = await admin
    .from("cobranca_servicos_pagamentos")
    .select("id, contratacao_id")
    .eq("situacao", "pendente")
    .limit(LIMITE);
  if (erroDosPendentes) throw new Error(`servicos: pagamentos pendentes ilegíveis (${erroDosPendentes.code ?? "?"})`);
  const suspensasAntes = new Set(((data ?? []) as Contratacao[]).filter((c) => c.situacao === "suspensa").map((c) => c.id));
  for (const p of (pendentes ?? []) as Array<{ id: string; contratacao_id: string }>) {
    try {
      const estado = await reconciliar(admin, p.id, { agora, adaptadorDe });
      if (estado === "pago" && suspensasAntes.has(p.contratacao_id)) resumo.reativadas += 1;
    } catch (e) {
      falhou("reconciliar", p.id, e);
    }
  }

  // 4. Suspensão: pendente com hoje > vencimento + 7 dias.
  const limite = somarDias(hoje, -DIAS_DE_TOLERANCIA);
  const { data: vencidos, error: erroDosVencidos } = await admin
    .from("cobranca_servicos_pagamentos")
    .select("id, contratacao_id, organization_id, vencimento")
    .eq("situacao", "pendente")
    .lt("vencimento", limite)
    .limit(LIMITE);
  if (erroDosVencidos) throw new Error(`servicos: pagamentos vencidos ilegíveis (${erroDosVencidos.code ?? "?"})`);
  for (const p of (vencidos ?? []) as Array<{ id: string; contratacao_id: string; organization_id: string; vencimento: string }>) {
    if (p.vencimento >= limite) continue;
    try {
      const { data: suspensa, error: e } = await admin
        .from("cobranca_servicos_contratacoes")
        .update({ situacao: "suspensa" })
        .eq("id", p.contratacao_id)
        .eq("cobranca", "mensal")
        .eq("situacao", "ativa")
        .select("id, nome_snapshot");
      if (e) throw new Error(`suspender (${e.code ?? "?"})`);
      const linha = ((suspensa ?? []) as Array<{ id: string; nome_snapshot: string }>)[0];
      if (!linha) continue;
      resumo.suspensas += 1;
      const { error: erroDoAviso } = await admin.from("agent_inbox_items").insert({
        organization_id: p.organization_id,
        kind: "cobranca",
        severity: "warn",
        title: `Serviço suspenso por falta de pagamento: ${linha.nome_snapshot}`,
        body: "A mensalidade deste serviço venceu há mais de 7 dias. Pague em Configurações › Serviços para reativar.",
        ref_kind: "servico_suspenso",
        ref_id: linha.id,
      });
      if (erroDoAviso) logger.warn("cobranca.servico_aviso_nao_aberto", { organization_id: p.organization_id, codigo: erroDoAviso.code ?? null });
    } catch (e) {
      falhou("suspender", p.contratacao_id, e);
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
    .select("provedor, cliente_ref, vencimento")
    .eq("contratacao_id", c.id)
    .order("vencimento", { ascending: false })
    .limit(24);
  if (error) throw new Error(`pagamentos (${error.code ?? "?"})`);
  const anteriores = (data ?? []) as Array<{ provedor: string; cliente_ref: string | null; vencimento: string }>;
  if (anteriores.some((p) => p.vencimento === vencimento)) return false;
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
    chaveIdempotencia: `servico:${c.id}:${vencimento}`,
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
