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

const avisados = new Map<string, number>();
const UMA_HORA_MS = 3_600_000;

/** Só para testes: a memória de "já avisei" é de processo. */
export function esquecerAvisosDeTokens(): void {
  avisados.clear();
}

/**
 * Chamado pelo seam a CADA chamada recusada por tokens esgotados: abre o aviso
 * de 100% na Central (um por empresa e ciclo; o banco deduplica) — a faixa do
 * topo sai do mesmo saldo. Barato quando já avisou: a memória do processo vale
 * até o fim do ciclo (no máximo 1 h, para o ciclo novo não herdar o silêncio).
 * Nunca lança para o chamador.
 */
export async function aoEsgotarTokens(orgId: string, agora: number = Date.now()): Promise<void> {
  const ate = avisados.get(orgId);
  if (ate !== undefined && agora < ate) return;
  try {
    const [{ createAdminClient }, { lerSaldoDeTokens }, { avisarTokens }, { normalizarIdioma }] = await Promise.all([
      import("@/lib/supabase/admin"),
      import("./tokens"),
      import("./avisos-de-tokens"),
      import("@/lib/i18n/idiomas"),
    ]);
    const admin = createAdminClient();
    const saldo = await lerSaldoDeTokens(admin, orgId);
    // O saldo pode ter voltado (crédito do admin entre a recusa e esta leitura): sem aviso.
    if (saldo.restante === null || saldo.restante > 0) return;
    const { data: org } = await admin.from("organizations").select("locale").eq("id", orgId).maybeSingle();
    const avisou = await avisarTokens(admin, orgId, 100, saldo, normalizarIdioma((org as { locale?: string | null } | null)?.locale ?? null));
    // Só memoriza quando o aviso foi aberto: falha do RPC (false) deixa a próxima recusa tentar de novo.
    if (!avisou) return;
    const fim = saldo.fim_do_ciclo ? Date.parse(saldo.fim_do_ciclo) : Number.NaN;
    avisados.set(orgId, Number.isFinite(fim) ? Math.min(fim, agora + UMA_HORA_MS) : agora + UMA_HORA_MS);
  } catch (err) {
    logger.warn("cobranca: aviso de tokens esgotados não pôde ser aberto", {
      organization_id: orgId,
      causa: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200),
    });
  }
}
