import { describe, expect, it, vi } from "vitest";

const tela = vi.hoisted(() => ({ chaves: {} as Record<string, string> }));
vi.mock("@/lib/instalacao/chaves-de-ia", async (orig) => {
  const real = await orig<typeof import("@/lib/instalacao/chaves-de-ia")>();
  return {
    ...real,
    chaveDaInstalacao: async (p: string, fonte: Record<string, string | undefined>) =>
      tela.chaves[p] ?? (fonte[real.VARIAVEL_DA_CHAVE_DE_IA[p as "openai"]] || null),
  };
});

import { LlmNotConfiguredError, resolveOrgLlmConfig } from "./credentials";

function poolFake(settingsLlm: unknown) {
  let n = 0;
  return {
    query: async () => {
      n += 1;
      return n === 1 ? { rows: [{ llm: settingsLlm }] } : { rows: [] };
    },
  } as never;
}

describe("resolveOrgLlmConfig — chave da tela da instalação", () => {
  it("a chave cadastrada pela tela vence a do .env", async () => {
    tela.chaves = { openai: "sk-da-tela" };
    const out = await resolveOrgLlmConfig(poolFake({ provider: "openai" }), { openaiApiKey: "sk-env" }, "org-1");
    expect(out.apiKey).toBe("sk-da-tela");
    expect(out.origemDaChave).toBe("chave_da_instalacao");
  });

  it("só a tela, sem .env, já resolve", async () => {
    tela.chaves = { openrouter: "sk-or-tela" };
    const out = await resolveOrgLlmConfig(poolFake({ provider: "openrouter" }), {}, "org-1");
    expect(out.apiKey).toBe("sk-or-tela");
  });

  it("sem tela, a env do cfg continua valendo; sem nada, LlmNotConfigured", async () => {
    tela.chaves = {};
    const out = await resolveOrgLlmConfig(poolFake({ provider: "anthropic" }), { anthropicApiKey: "sk-ant" }, "org-1");
    expect(out.apiKey).toBe("sk-ant");
    await expect(resolveOrgLlmConfig(poolFake({ provider: "openai" }), {}, "org-1")).rejects.toBeInstanceOf(
      LlmNotConfiguredError,
    );
  });
});
