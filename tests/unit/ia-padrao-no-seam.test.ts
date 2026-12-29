/**
 * IA PADRÃO DA ORGANIZAÇÃO no seam (spec 2026-12-29): agente no "Padrão da
 * organização" (`llmOverride.iaPadrao`) usa o provedor+modelo da INSTALAÇÃO com a
 * chave da instalação — mesmo quando a organização tem chave própria — e por isso
 * cai no gate de tokens. Sem IA padrão configurada: recusa antes de qualquer
 * provedor, sem modelo de reserva, e abre um aviso na Central.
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
import { IaPadraoNaoConfiguradaError, TITULO_IA_PADRAO_AUSENTE } from "@/lib/ai/ia-padrao";
import { esquecerCacheDeTokens } from "@/lib/cobranca/gate-de-tokens";
import { esquecerMemoDosModulos } from "@/lib/instalacao/modulos";

const ORG = "55555555-5555-4555-8555-555555555555";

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
    response: { id: "r", modelId: "claude-do-plano" },
    steps: [],
    responseMessages: [],
    toolCalls: [],
    finishReason: "stop",
  } as never);
});

function poolFalso(e: { padrao: boolean; restante: number | null; binding?: boolean; habilitados?: string[] }) {
  const sqls: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    sqls.push({ sql, params });
    if (sql.includes("platform_config")) {
      return {
        rows: e.padrao
          ? [
              { chave: "IA_PADRAO_PROVEDOR", valor: "anthropic" },
              { chave: "IA_PADRAO_MODELO", valor: "claude-do-plano" },
            ]
          : [],
      };
    }
    if (sql.includes("ai_purpose_bindings")) {
      return {
        rows: e.binding
          ? [{ purpose: "agent_turn", provider: "openai", credential_id: "cred-1", model_id: "gpt-do-painel", base_url: null, is_enabled: true }]
          : [],
      };
    }
    if (sql.includes("fn_cobranca_ligada")) return { rows: [{ ligada: true }] };
    if (sql.includes("fn_limite_do_plano")) return { rows: [{ teto: null, gasto: null }] };
    if (sql.includes("fn_saldo_de_tokens")) {
      return { rows: [{ s: { cota_plano: 100, usado_no_ciclo: 0, extras_disponiveis: 0, restante: e.restante, inicio_do_ciclo: null, fim_do_ciclo: null } }] };
    }
    if (sql.includes("settings->'llm'") || sql.includes("left join ai_budgets")) {
      return {
        rows: [{ llm: { provider: "openai", default_model: "gpt-da-org", params: {}, enabled_models: e.habilitados ?? [] }, teto: null, modo: "off", efetivo_em: null, limiar_pct: 80 }],
      };
    }
    // A organização TEM chave própria: o padrão não pode usá-la.
    if (sql.includes("ai_provider_credentials")) {
      return { rows: [{ id: "cred-1", api_key_encrypted: Buffer.alloc(1), api_key_iv: Buffer.alloc(1), api_key_tag: Buffer.alloc(1) }] };
    }
    if (sql.includes("insert into llm_calls")) return { rows: [{ id: "call-1" }] };
    return { rows: [] };
  });
  return { pool: { query } as never, sqls };
}

const chavesUsadas: string[] = [];
const registry = {
  anthropic: (k: string, modelo: string) => {
    chavesUsadas.push(k);
    return { specificationVersion: "v3", provider: "anthropic", modelId: modelo };
  },
  openai: (k: string, modelo: string) => {
    chavesUsadas.push(k);
    return { specificationVersion: "v3", provider: "openai", modelId: modelo };
  },
} as never;

async function chamar(e: { padrao: boolean; restante?: number | null; binding?: boolean; habilitados?: string[] }) {
  chavesUsadas.length = 0;
  const p = poolFalso({ ...e, restante: e.restante ?? null });
  let lancou: unknown = null;
  try {
    await runModelCall(
      p.pool,
      { anthropicApiKey: "sk-ant-instalacao", cacheTtl: "1h" },
      {
        tenantId: ORG,
        purpose: "agent_turn",
        model: "modelo-retrato-da-versao",
        llmOverride: { provider: "openai", credentialId: "cred-1", iaPadrao: true },
        messages: [{ role: "user", content: "oi" }],
      },
      { registry },
    );
  } catch (err) {
    lancou = err;
  }
  return { ...p, lancou };
}

const insertsDeLlmCalls = (s: Array<{ sql: string; params: unknown[] }>) => s.filter((x) => x.sql.includes("insert into llm_calls"));

describe("IA padrão no runModelCall", () => {
  it("⭐ usa provedor+modelo da instalação com a CHAVE DA INSTALAÇÃO, mesmo com chave própria da org", async () => {
    const r = await chamar({ padrao: true });
    expect(r.lancou).toBeNull();
    expect(chavesUsadas).toEqual(["sk-ant-instalacao"]);
    const chamada = vi.mocked(generateText).mock.calls[0]![0] as { model: { modelId: string } };
    expect(chamada.model.modelId).toBe("claude-do-plano");
    const linha = insertsDeLlmCalls(r.sqls)[0]!;
    expect(linha.params[linha.params.length - 1]).toBe(true);
  });

  it("o gate de tokens do plano se aplica (restante 0 → TokensEsgotadosError)", async () => {
    const r = await chamar({ padrao: true, restante: 0 });
    expect(r.lancou).toBeInstanceOf(TokensEsgotadosError);
    expect(vi.mocked(generateText)).not.toHaveBeenCalled();
  });

  it("sem IA padrão configurada: recusa, sem provedor nenhum, e abre o aviso na Central", async () => {
    const r = await chamar({ padrao: false });
    expect(r.lancou).toBeInstanceOf(IaPadraoNaoConfiguradaError);
    expect(vi.mocked(generateText)).not.toHaveBeenCalled();
    expect(chavesUsadas).toEqual([]);
    const aviso = r.sqls.find((x) => x.sql.includes("insert into agent_inbox_items"));
    expect(aviso?.params).toContain(TITULO_IA_PADRAO_AUSENTE);
    expect(insertsDeLlmCalls(r.sqls)[0]?.params).toContain("ia_padrao_nao_configurada");
  });

  it("ignora o binding do painel de provedores e o enabled_models da org", async () => {
    const r = await chamar({ padrao: true, binding: true, habilitados: ["gpt-da-org"] });
    expect(r.lancou).toBeNull();
    expect(chavesUsadas).toEqual(["sk-ant-instalacao"]);
    const chamada = vi.mocked(generateText).mock.calls[0]![0] as { model: { modelId: string } };
    expect(chamada.model.modelId).toBe("claude-do-plano");
  });
});
