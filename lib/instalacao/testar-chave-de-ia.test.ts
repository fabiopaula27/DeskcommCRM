import { describe, expect, it, vi } from "vitest";

import { testarChaveDeIa } from "./testar-chave-de-ia";

const resposta = (status: number) => new Response("{}", { status });

describe("testarChaveDeIa", () => {
  it("OpenAI: lista modelos com Bearer e aceita 200", async () => {
    const f = vi.fn(async () => resposta(200));
    expect(await testarChaveDeIa("openai", "sk-abc", f)).toEqual({ ok: true });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/models");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-abc");
    expect(init.signal).toBeDefined();
  });

  it("Anthropic: x-api-key + anthropic-version", async () => {
    const f = vi.fn(async () => resposta(200));
    await testarChaveDeIa("anthropic", "sk-ant", f);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/models");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("sk-ant");
    expect((init.headers as Record<string, string>)["anthropic-version"]).toBeTruthy();
  });

  it("OpenRouter: confere a própria chave (a lista de modelos é pública)", async () => {
    const f = vi.fn(async () => resposta(200));
    await testarChaveDeIa("openrouter", "sk-or", f);
    expect(String(f.mock.calls[0]![0])).toMatch(/\/key$/);
  });

  it("401/403 → recusada", async () => {
    expect(await testarChaveDeIa("openai", "sk-x", async () => resposta(401))).toEqual({ ok: false, motivo: "recusada" });
    expect(await testarChaveDeIa("openai", "sk-x", async () => resposta(403))).toEqual({ ok: false, motivo: "recusada" });
  });

  it("erro de rede/timeout ou 5xx → indisponível, e a chave não aparece no motivo", async () => {
    const r = await testarChaveDeIa("openai", "sk-segredo", async () => {
      throw new Error("timeout sk-segredo");
    });
    expect(r).toEqual({ ok: false, motivo: "indisponivel" });
    expect(await testarChaveDeIa("openai", "sk-x", async () => resposta(503))).toEqual({ ok: false, motivo: "indisponivel" });
  });
});
