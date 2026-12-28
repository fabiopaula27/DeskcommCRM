/**
 * O gate dos planos em tokens (spec 2026-12-28-planos-em-tokens, decisões 1, 5 e 6).
 *
 * `runModelCall` (via `aplicarOrcamento`) pergunta aqui, ANTES de sair byte
 * para o provedor, se a organização ainda tem tokens — e só quando a chave
 * carregada é a DA INSTALAÇÃO: credencial própria (BYOK) nunca conta nem bloqueia.
 *
 * A fonte da verdade é `public.fn_saldo_de_tokens` (migration 9138), lida pelo
 * MESMO pool do seam. Ela também grava a contabilidade do ciclo, por isso é
 * chamada e não reimplementada aqui; o resultado fica 30 s em memória por org
 * para não custar uma query por chamada de modelo.
 *
 * FALHA ABERTA: erro ao ler o saldo NUNCA bloqueia o atendimento — a chamada
 * segue e a causa vai para o log estruturado. Erro não entra no cache.
 */
import type pg from "pg";

import { LlmBudgetExceededError } from "@/lib/agent-engine/edge/llm/erros-de-orcamento";
import { logger } from "@/lib/logger";

/**
 * Recusa por cota de tokens do plano esgotada.
 *
 * Estende `LlmBudgetExceededError` de propósito: todos os chamadores que já
 * tratam a recusa de orçamento (escolta de handoff do turno, cancelamento
 * terminal na fila, roteador que cai no fallback, agente do sistema que pula
 * a rodada, rotas de proposta) passam a tratar esta do mesmo jeito sem uma
 * segunda lista de `instanceof` para manter. Onde o tratamento precisa ser
 * DIFERENTE (sem aviso ao cliente final; follow-up pula em vez de passar a
 * conversa), o chamador testa esta classe primeiro.
 */
export class TokensEsgotadosError extends LlmBudgetExceededError {
  readonly code = "tokens_esgotados" as const;
  constructor() {
    super(
      "tokens de IA do plano esgotados — chamada com a chave da instalação recusada antes de sair byte para o provedor; aguarde a virada do ciclo ou peça tokens extras a quem vende o plano",
    );
  }
}

export const TTL_DO_SALDO_MS = 30_000;

type Veredito = "liberado" | "esgotado";

const cache = new Map<string, { veredito: Veredito; em: number }>();

/** Só para testes: o cache é de processo. */
export function esquecerCacheDeTokens(): void {
  cache.clear();
}

function restanteDe(s: unknown): number | null | undefined {
  if (s === null || typeof s !== "object") return undefined;
  const r = (s as { restante?: unknown }).restante;
  if (r === null) return null;
  const n = typeof r === "string" ? Number(r) : typeof r === "number" ? r : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
}

export async function conferirSaldoDeTokens(
  db: Pick<pg.Pool, "query">,
  orgId: string,
  agora: number = Date.now(),
): Promise<Veredito> {
  const guardado = cache.get(orgId);
  if (guardado !== undefined && agora - guardado.em < TTL_DO_SALDO_MS) return guardado.veredito;

  let restante: number | null | undefined;
  try {
    const { rows } = await db.query<{ s: unknown }>("select public.fn_saldo_de_tokens($1) as s", [orgId]);
    restante = restanteDe(rows[0]?.s);
  } catch (err) {
    logger.warn("cobranca: saldo de tokens não pôde ser lido — a chamada SEGUE (falha aberta)", {
      organization_id: orgId,
      causa: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200),
      code: (err as { code?: unknown } | null)?.code ?? null,
    });
    return "liberado";
  }
  if (restante === undefined) {
    logger.warn("cobranca: saldo de tokens em forma inesperada — a chamada SEGUE (falha aberta)", {
      organization_id: orgId,
    });
    return "liberado";
  }

  const veredito: Veredito = restante !== null && restante <= 0 ? "esgotado" : "liberado";
  cache.set(orgId, { veredito, em: agora });
  return veredito;
}

/**
 * Chamado pelo seam quando uma chamada é recusada por tokens esgotados.
 * Ponto de extensão da Task 4 do plano (aviso de 100% na Central e faixa no
 * topo); nesta etapa não faz nada. Nunca deve lançar para o chamador.
 */
export async function aoEsgotarTokens(_orgId: string): Promise<void> {
  // A Task 4 preenche este corpo.
}
