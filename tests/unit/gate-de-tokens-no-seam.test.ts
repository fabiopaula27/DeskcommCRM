/**
 * PLANOS EM TOKENS — o gate dentro do seam (`runModelCall`) e a origem da chave
 * gravada em `llm_calls.chave_da_instalacao` (spec 2026-12-28, decisões 1 e 6).
 *
 * O que se prova aqui é a LIGAÇÃO: com a chave da instalação e saldo zero, a
 * chamada é recusada sem tocar no provedor; com BYOK, saldo nulo (ilimitado) ou
 * leitura quebrada, ela segue. A regra do saldo é do banco (`fn_saldo_de_tokens`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { generateText } from "ai";

vi.mock("ai", async (original) => ({
  ...(await original<typeof import("ai")>()),
  generateText: vi.fn(),
}));
vi.mock("@/lib/crypto/aes_gcm", async (original) => ({
  ...(await original<typeof import("@/lib/crypto/aes_gcm")>()),
  decryptKey: () => "sk-da-organizacao",
}));

import { runModelCall, TokensEsgotadosError } from "@/lib/agent-engine/edge/llm/run-model-call";
import { esquecerCacheDeTokens } from "@/lib/cobranca/gate-de-tokens";
import { esquecerMemoDosModulos } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";

const ORG = "44444444-4444-4444-8444-444444444444";

beforeEach(() => {
  esquecerMemoDosModulos();
  esquecerCacheDeTokens();
  vi.mocked(generateText).mockReset();
  vi.mocked(generateText).mockResolvedValue({
    text: "ok",
    usage: {
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
    },
    response: { id: "r", modelId: "claude-padrao" },
    steps: [],
    responseMessages: [],
    toolCalls: [],
    finishReason: "stop",
  } as never);
});

interface Estado {
  byok?: boolean;
  /** `restante` devolvido por fn_saldo_de_tokens, ou 'erro'. */
  restante?: number | string | null | "erro";
}

function poolFalso(estado: Estado) {
  const sqls: string[] = [];
  const llmCalls: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    sqls.push(sql);
    if (sql.includes("fn_cobranca_ligada")) return { rows: [{ ligada: true }] };
    if (sql.includes("fn_limite_do_plano")) return { rows: [{ teto: null, gasto: null }] };
    if (sql.includes("fn_saldo_de_tokens")) {
      if (estado.restante === "erro") throw new Error("banco fora");
      return {
        rows: [
          {
            s: {
              cota_plano: 100,
              usado_no_ciclo: 100,
              extras_disponiveis: 0,
              restante: estado.restante === undefined ? 0 : estado.restante,
              inicio_do_ciclo: null,
              fim_do_ciclo: null,
            },
          },
        ],
      };
    }
    if (sql.includes("settings->'llm'") || sql.includes("left join ai_budgets")) {
      return {
        rows: [
          {
            llm: { provider: "anthropic", default_model: "claude-padrao", params: {}, enabled_models: [] },
            teto: null,
            modo: "off",
            efetivo_em: null,
            limiar_pct: 80,
          },
        ],
      };
    }
    if (sql.includes("ai_provider_credentials")) {
      return {
        rows: estado.byok
          ? [{ id: "cred-1", api_key_encrypted: Buffer.alloc(1), api_key_iv: Buffer.alloc(1), api_key_tag: Buffer.alloc(1) }]
          : [],
      };
    }
    if (sql.includes("insert into llm_calls")) {
      llmCalls.push({ sql, params });
      return { rows: [{ id: "call-1" }] };
    }
    return { rows: [] };
  });
  return { pool: { query } as never, sqls, llmCalls };
}

const registry = {
  anthropic: (_k: string, modelo: string) => ({ specificationVersion: "v3", provider: "anthropic", modelId: modelo }),
} as never;

async function chamar(estado: Estado) {
  const p = poolFalso(estado);
  let lancou: unknown = null;
  try {
    await runModelCall(
      p.pool,
      { anthropicApiKey: "sk-ant-x", cacheTtl: "1h" },
      { tenantId: ORG, purpose: "agent_preview", messages: [{ role: "user", content: "oi" }] },
      { registry },
    );
  } catch (err) {
    lancou = err;
  }
  return { ...p, lancou };
}

/** O valor de `chave_da_instalacao` gravado: a coluna é a ÚLTIMA da lista do insert. */
function chaveGravada(c: { sql: string; params: unknown[] }): unknown {
  expect(c.sql).toMatch(/chave_da_instalacao\)/);
  return c.params[c.params.length - 1];
}

describe("gate de tokens no runModelCall", () => {
  it("chave da instalação + restante 0 → TokensEsgotadosError sem chamar o provedor, e a recusa vira linha", async () => {
    const r = await chamar({ restante: 0 });
    expect(r.lancou).toBeInstanceOf(TokensEsgotadosError);
    expect(vi.mocked(generateText)).not.toHaveBeenCalled();
    expect(r.llmCalls).toHaveLength(1);
    expect(r.llmCalls[0]!.params).toContain("tokens_esgotados");
    expect(chaveGravada(r.llmCalls[0]!)).toBe(true);
  });

  it("restante null (ilimitado) → chama o provedor", async () => {
    const r = await chamar({ restante: null });
    expect(r.lancou).toBeNull();
    expect(vi.mocked(generateText)).toHaveBeenCalledTimes(1);
  });

  it("BYOK com restante 0 → chama o provedor e nem consulta o saldo", async () => {
    const r = await chamar({ byok: true, restante: 0 });
    expect(r.lancou).toBeNull();
    expect(vi.mocked(generateText)).toHaveBeenCalledTimes(1);
    expect(r.sqls.some((s) => s.includes("fn_saldo_de_tokens"))).toBe(false);
  });

  it("leitura do saldo falhou → chama o provedor (falha aberta)", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const r = await chamar({ restante: "erro" });
    expect(r.lancou).toBeNull();
    expect(vi.mocked(generateText)).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("linha de sucesso grava chave_da_instalacao = true com a chave da instalação", async () => {
    const r = await chamar({ restante: 50 });
    expect(r.llmCalls).toHaveLength(1);
    expect(chaveGravada(r.llmCalls[0]!)).toBe(true);
  });

  it("linha de sucesso grava chave_da_instalacao = false com BYOK", async () => {
    const r = await chamar({ byok: true });
    expect(r.llmCalls).toHaveLength(1);
    expect(chaveGravada(r.llmCalls[0]!)).toBe(false);
  });
});
