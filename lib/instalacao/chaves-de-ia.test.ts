import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  linhas: [] as Array<{ provider: string; api_key_encrypted: string; ultimos4: string }>,
  erro: null as null | { message: string },
  lancar: false,
  decrypt: vi.fn(async (_a: unknown, c: string) => `plain:${c}`),
  warn: vi.fn(),
  selects: 0,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: async () => {
        mocks.selects += 1;
        if (mocks.lancar) throw new Error("boom");
        return { data: mocks.erro ? null : mocks.linhas, error: mocks.erro };
      },
    }),
  }),
}));
vi.mock("@/lib/webhooks/secrets", () => ({ decryptWebhookSecret: mocks.decrypt }));
vi.mock("@/lib/logger", () => ({ logger: { warn: mocks.warn, info: vi.fn(), error: vi.fn() } }));

import {
  chaveDaInstalacao,
  chaveDaInstalacaoSync,
  invalidarChavesDaInstalacao,
  provedoresComChaveDaInstalacao,
  resumoDasChavesDaInstalacao,
} from "./chaves-de-ia";

const ENV = { OPENAI_API_KEY: "sk-env-openai", ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: undefined };

beforeEach(() => {
  mocks.linhas = [];
  mocks.erro = null;
  mocks.lancar = false;
  mocks.selects = 0;
  mocks.warn.mockClear();
  mocks.decrypt.mockClear();
  invalidarChavesDaInstalacao();
});

describe("chaveDaInstalacao", () => {
  it("chave da tela vence a variável de ambiente", async () => {
    mocks.linhas = [{ provider: "openai", api_key_encrypted: "\\xab", ultimos4: "3f9a" }];
    expect(await chaveDaInstalacao("openai", ENV)).toBe("plain:\\xab");
  });

  it("sem chave na tela, cai para a env; env vazia é ausente", async () => {
    expect(await chaveDaInstalacao("openai", ENV)).toBe("sk-env-openai");
    expect(await chaveDaInstalacao("anthropic", ENV)).toBeNull();
    expect(await chaveDaInstalacao("google", ENV)).toBeNull();
  });

  it("falha do banco nunca lança: cai na env e loga sem a chave", async () => {
    mocks.lancar = true;
    expect(await chaveDaInstalacao("openai", ENV)).toBe("sk-env-openai");
    mocks.erro = { message: "relation does not exist" };
    mocks.lancar = false;
    invalidarChavesDaInstalacao();
    expect(await chaveDaInstalacao("openai", ENV)).toBe("sk-env-openai");
    expect(mocks.warn).toHaveBeenCalled();
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain("sk-");
  });

  it("decifrar que falha cai na env daquele provedor", async () => {
    mocks.linhas = [{ provider: "openai", api_key_encrypted: "\\xab", ultimos4: "3f9a" }];
    mocks.decrypt.mockResolvedValueOnce(null as unknown as string);
    expect(await chaveDaInstalacao("openai", ENV)).toBe("sk-env-openai");
  });

  it("cacheia por 60 s e invalidar relê", async () => {
    await chaveDaInstalacao("openai", ENV);
    await chaveDaInstalacao("anthropic", ENV);
    expect(mocks.selects).toBe(1);
    invalidarChavesDaInstalacao();
    await chaveDaInstalacao("openai", ENV);
    expect(mocks.selects).toBe(2);
  });

  it("expira em 60 s", async () => {
    vi.useFakeTimers();
    try {
      await chaveDaInstalacao("openai", ENV);
      vi.advanceTimersByTime(61_000);
      await chaveDaInstalacao("openai", ENV);
      expect(mocks.selects).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("variante síncrona", () => {
  it("antes de aquecer devolve a env; depois devolve a da tela", async () => {
    mocks.linhas = [{ provider: "anthropic", api_key_encrypted: "\\xcd", ultimos4: "abcd" }];
    expect(chaveDaInstalacaoSync("anthropic", ENV)).toBeNull();
    await chaveDaInstalacao("anthropic", ENV);
    expect(chaveDaInstalacaoSync("anthropic", ENV)).toBe("plain:\\xcd");
  });
});

describe("provedores e resumo", () => {
  it("provedores com chave somam tela e env", async () => {
    mocks.linhas = [{ provider: "anthropic", api_key_encrypted: "\\xcd", ultimos4: "abcd" }];
    const p = await provedoresComChaveDaInstalacao(ENV);
    expect(p.openai).toBe(true);
    expect(p.anthropic).toBe(true);
    expect(p.openrouter).toBe(false);
  });

  it("resumo só traz os 4 últimos e a origem, nunca a chave", async () => {
    mocks.linhas = [{ provider: "openai", api_key_encrypted: "\\xab", ultimos4: "3f9a" }];
    const r = await resumoDasChavesDaInstalacao(ENV);
    expect(r).toEqual([
      { provider: "anthropic", naTela: false, ultimos4: null, noServidor: false, ilegivel: false },
      { provider: "openai", naTela: true, ultimos4: "3f9a", noServidor: true, ilegivel: false },
      { provider: "openrouter", naTela: false, ultimos4: null, noServidor: false, ilegivel: false },
    ]);
    expect(JSON.stringify(r)).not.toContain("plain");
  });
});

describe("chave salva que não decifra", () => {
  it("o resumo marca ilegivel em vez de dar a chave como válida", async () => {
    mocks.linhas = [{ provider: "openai", api_key_encrypted: "\\xab", ultimos4: "3f9a" }];
    mocks.decrypt.mockResolvedValueOnce(null as unknown as string);
    const r = await resumoDasChavesDaInstalacao({});
    expect(r.find((c) => c.provider === "openai")).toMatchObject({ naTela: true, ilegivel: true });
  });
});

describe("lerAmbienteDaInstalacao", () => {
  it("chavesDeProvedor considera a chave da tela", async () => {
    const { lerAmbienteDaInstalacao } = await import("./chaves-de-ia");
    mocks.linhas = [{ provider: "openrouter", api_key_encrypted: "\\xef", ultimos4: "zzzz" }];
    const a = await lerAmbienteDaInstalacao({});
    expect(a.chavesDeProvedor.openrouter).toBe(true);
    expect(a.chavesDeProvedor.openai).toBe(false);
  });
});
