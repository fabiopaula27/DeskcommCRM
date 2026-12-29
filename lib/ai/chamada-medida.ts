/**
 * A chamada de modelo FORA de `runModelCall`, medida como dentro dele.
 *
 * O gate dos planos em tokens (`lib/cobranca/gate-de-tokens.ts`) e a linha de
 * `llm_calls` só existiam no seam. Resumo do lead, resumo da conversa, rascunho
 * por áudio, chat do relatório, quadro do onboarding, clima, mídia, Jev,
 * memória e busca chamam o provedor direto — e o que saía pela chave da
 * instalação não contava para a cota nem era recusado quando ela acabava.
 *
 * A régua é a MESMA do seam (decisão 1 da spec dos planos em tokens):
 *  - chave da INSTALAÇÃO + cobrança ligada → pergunta o saldo antes de sair
 *    byte; esgotado = `TokensEsgotadosError`, aviso na Central, linha de erro;
 *    erro de leitura do saldo = segue (falha ABERTA);
 *  - chave da ORGANIZAÇÃO (BYOK) → nunca bloqueia, mas registra o uso;
 *  - toda chamada concluída deixa uma linha `ok` com os tokens e
 *    `chave_da_instalacao`; gravar a linha nunca derruba a chamada.
 *
 * Chamada direta nova de SDK fora daqui e do seam é reprovada por
 * `tests/unit/chamada-de-modelo-medida.test.ts`.
 */
import type pg from "pg";

import { costCents } from "@/lib/agent-engine/edge/llm/pricing";
import { aoEsgotarTokens, conferirSaldoDeTokens, TokensEsgotadosError } from "@/lib/cobranca/gate-de-tokens";
import { cobrancaLigadaComMemo } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";

export interface RastroDaChamadaMedida {
  db: Pick<pg.Pool, "query">;
  organizationId: string;
  purpose: string;
  provider: string;
  model: string;
  /** De QUEM é a chave: só a da instalação consulta (e consome) a cota do plano. */
  chaveDaInstalacao: boolean;
  contactId?: string | null;
  agentId?: string | null;
}

/** O formato de `usage` do AI SDK (generateText/generateObject/embed). */
export interface UsoDoSdk {
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
  cachedInputTokens?: number | undefined;
  tokens?: number | undefined;
}

function inteiro(n: unknown): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

async function gravar(r: RastroDaChamadaMedida, linha: {
  status: "ok" | "erro";
  uso?: UsoDoSdk | undefined;
  latencyMs: number;
  erro?: unknown;
}): Promise<void> {
  const entrada = inteiro(linha.uso?.inputTokens ?? linha.uso?.tokens);
  const saida = inteiro(linha.uso?.outputTokens);
  const cache = inteiro(linha.uso?.cachedInputTokens);
  const custo =
    linha.status === "ok"
      ? costCents(r.model, { inputTokens: entrada, outputTokens: saida, cacheReadTokens: cache, cacheWriteTokens: 0 })
      : null;
  const mensagem =
    linha.erro === undefined ? null : (linha.erro instanceof Error ? linha.erro.message : String(linha.erro)).slice(0, 500);
  const codigo =
    linha.erro instanceof TokensEsgotadosError ? "tokens_esgotados" : linha.erro === undefined ? null : "erro_do_provedor";
  try {
    await r.db.query(
      `insert into llm_calls
         (organization_id, contact_id, purpose, provider, model,
          input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_cents, latency_ms,
          status, error_code, error_message, origem_da_escolha, agent_id, chave_da_instalacao)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, $11, $12, $13, 'fora_do_seam', $14, $15)`,
      [
        r.organizationId,
        r.contactId ?? null,
        r.purpose,
        r.provider || "desconhecido",
        r.model || "desconhecido",
        entrada,
        saida,
        cache,
        custo,
        Math.max(0, Math.round(linha.latencyMs)),
        linha.status,
        codigo,
        mensagem,
        r.agentId ?? null,
        r.chaveDaInstalacao,
      ],
    );
  } catch (err) {
    logger.warn("llm: uso fora do seam não pôde ser registrado — a chamada segue", {
      organization_id: r.organizationId,
      purpose: r.purpose,
      causa: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200),
    });
  }
}

/**
 * O gate, ANTES de sair byte. Lança `TokensEsgotadosError` só com a chave da
 * instalação, a cobrança ligada e o saldo esgotado; qualquer falha de leitura
 * libera (a mesma falha aberta do seam).
 */
export async function conferirTokensAntesDaChamada(r: RastroDaChamadaMedida): Promise<void> {
  if (!r.chaveDaInstalacao) return;
  let esgotado = false;
  try {
    esgotado =
      (await cobrancaLigadaComMemo(r.db)) && (await conferirSaldoDeTokens(r.db, r.organizationId)) === "esgotado";
  } catch {
    return;
  }
  if (!esgotado) return;
  const erro = new TokensEsgotadosError();
  await aoEsgotarTokens(r.organizationId).catch(() => {});
  await gravar(r, { status: "erro", latencyMs: 0, erro });
  logger.warn("llm: chamada fora do seam recusada — tokens de IA do plano esgotados", {
    organization_id: r.organizationId,
    purpose: r.purpose,
  });
  throw erro;
}

/** A linha `ok` de uma chamada concluída. Nunca lança. */
export async function registrarUsoDaChamada(r: RastroDaChamadaMedida, uso: UsoDoSdk | undefined, latencyMs: number) {
  await gravar(r, { status: "ok", uso, latencyMs });
}

/** A linha `erro` de uma chamada que o provedor recusou. Nunca lança. */
export async function registrarFalhaDaChamada(r: RastroDaChamadaMedida, erro: unknown, latencyMs: number) {
  await gravar(r, { status: "erro", latencyMs, erro });
}

/**
 * Gate + chamada + registro, para quem tem a resposta inteira de uma vez
 * (`generateText`, `generateObject`, `embed`, `embedMany`, transcrição). O erro
 * do provedor é registrado e relançado intacto — quem chama trata como antes.
 */
export async function chamarModeloMedido<T>(
  r: RastroDaChamadaMedida,
  chamar: () => Promise<T>,
  usoDe: (resultado: T) => UsoDoSdk | undefined = (x) => (x as { usage?: UsoDoSdk } | null)?.usage,
): Promise<T> {
  await conferirTokensAntesDaChamada(r);
  const inicio = Date.now();
  let resultado: T;
  try {
    resultado = await chamar();
  } catch (erro) {
    await registrarFalhaDaChamada(r, erro, Date.now() - inicio);
    throw erro;
  }
  await registrarUsoDaChamada(r, usoDe(resultado), Date.now() - inicio);
  return resultado;
}

/** O que a tela diz quando a chamada fora do seam é recusada pela cota. */
export const MENSAGEM_TOKENS_ESGOTADOS =
  "Os tokens de IA do plano acabaram. Aguarde a virada do ciclo ou peça tokens extras a quem vende o plano.";

/**
 * O rastro a partir do que `resolverModeloDoPonto` devolveu: origem `padrao` é
 * a chave da instalação; binding e credencial são da organização.
 */
export function rastroDoModeloResolvido(
  db: Pick<pg.Pool, "query">,
  modelo: { modelId: string; origem: string; provider: string },
  d: { organizationId: string; purpose: string; contactId?: string | null; agentId?: string | null },
): RastroDaChamadaMedida {
  return {
    db,
    ...d,
    provider: modelo.provider || provedorDoId(modelo.modelId ?? ""),
    model: modelo.modelId ?? "",
    chaveDaInstalacao: modelo.origem === "padrao",
  };
}

/** `anthropic/claude-x` → `anthropic`; id sem prefixo → `desconhecido`. */
export function provedorDoId(modelId: string): string {
  const i = modelId.indexOf("/");
  return i > 0 ? modelId.slice(0, i) : modelId.startsWith("claude") ? "anthropic" : modelId.startsWith("gpt") ? "openai" : "desconhecido";
}
