import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  escrita: vi.fn(),
  ligada: true,
  audit: vi.fn(),
  upsert: vi.fn(),
  apagarEq: vi.fn(),
  encrypt: vi.fn(),
  testar: vi.fn(),
  invalidar: vi.fn(),
  suporte: null as Response | null,
}));
vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>()),
  requirePlatformAdminEscrita: h.escrita,
}));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: async () => h.ligada }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/webhooks/secrets", () => ({ encryptWebhookSecret: h.encrypt }));
vi.mock("@/lib/instalacao/testar-chave-de-ia", () => ({ testarChaveDeIa: h.testar }));
vi.mock("@/lib/instalacao/chaves-de-ia", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/instalacao/chaves-de-ia")>()),
  invalidarChavesDaInstalacao: h.invalidar,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      expect(tabela).toBe("platform_ai_keys");
      return { upsert: h.upsert, delete: () => ({ eq: h.apagarEq }) };
    },
  }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => h.suporte }));

import { EscritaDePlatformAdminNegada } from "@/lib/auth/requirePlatformAdmin";

import { DELETE, PUT } from "./route";

const CHAVE = "sk-proj-segredo-de-teste-3f9a";
const params = (provider: string) => ({ params: Promise.resolve({ provider }) });
const salvar = (provider: string, corpo: unknown) =>
  PUT(
    new NextRequest(`http://localhost/api/v1/admin/cobranca/ia/chaves/${provider}`, {
      method: "PUT",
      body: JSON.stringify(corpo),
      headers: { "content-type": "application/json" },
    }),
    params(provider),
  );
const remover = (provider: string) =>
  DELETE(new NextRequest(`http://localhost/api/v1/admin/cobranca/ia/chaves/${provider}`, { method: "DELETE" }), params(provider));

beforeEach(() => {
  vi.clearAllMocks();
  h.ligada = true;
  h.suporte = null;
  h.escrita.mockResolvedValue({ user: { id: "dono" }, platformAdmin: { scope: "full" } });
  h.upsert.mockResolvedValue({ error: null });
  h.apagarEq.mockResolvedValue({ error: null });
  h.encrypt.mockResolvedValue("\\xcifrado");
  h.testar.mockResolvedValue({ ok: true });
});

describe("PUT chave de IA da instalação", () => {
  it("⭐ testa, grava cifrada, invalida o cache e audita SEM a chave", async () => {
    const res = await salvar("openai", { api_key: CHAVE });
    expect(res.status).toBe(200);
    expect(h.testar).toHaveBeenCalledWith("openai", CHAVE);
    expect(h.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "openai", api_key_encrypted: "\\xcifrado", ultimos4: "3f9a", updated_by: "dono" }),
      { onConflict: "provider" },
    );
    expect(h.invalidar).toHaveBeenCalled();
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.chave_de_ia_trocada" }));
    const corpo = await res.text();
    expect(corpo).not.toContain(CHAVE);
    expect(JSON.parse(corpo).data).toEqual({ provider: "openai", ultimos4: "3f9a" });
    expect(JSON.stringify(h.audit.mock.calls)).not.toContain(CHAVE);
  });

  it("chave recusada pelo provedor → 422 e nada gravado", async () => {
    h.testar.mockResolvedValue({ ok: false, motivo: "recusada" });
    const res = await salvar("anthropic", { api_key: CHAVE });
    expect(res.status).toBe(422);
    expect(h.upsert).not.toHaveBeenCalled();
    expect(await res.text()).not.toContain(CHAVE);
  });

  it("provedor fora do ar → 502 e nada gravado", async () => {
    h.testar.mockResolvedValue({ ok: false, motivo: "indisponivel" });
    expect((await salvar("openrouter", { api_key: CHAVE })).status).toBe(502);
    expect(h.upsert).not.toHaveBeenCalled();
  });

  it("provedor sem chave de plataforma (google) → 404", async () => {
    expect((await salvar("google", { api_key: CHAVE })).status).toBe(404);
  });

  it("corpo inválido → 422", async () => {
    expect((await salvar("openai", { api_key: "" })).status).toBe(422);
    expect((await salvar("openai", { api_key: CHAVE, extra: 1 })).status).toBe(422);
  });

  it("cifra indisponível → 422 sem gravar em claro", async () => {
    h.encrypt.mockResolvedValue(null);
    expect((await salvar("openai", { api_key: CHAVE })).status).toBe(422);
    expect(h.upsert).not.toHaveBeenCalled();
  });

  it("não-admin é barrado antes de testar a chave", async () => {
    h.escrita.mockRejectedValue(new EscritaDePlatformAdminNegada("forbidden_scope", "somente leitura"));
    const res = await salvar("openai", { api_key: CHAVE });
    expect(res.status).toBeGreaterThanOrEqual(401);
    expect(h.testar).not.toHaveBeenCalled();
  });

  it("suporte em leitura é barrado antes do efeito", async () => {
    h.suporte = new Response(null, { status: 403 });
    expect((await salvar("openai", { api_key: CHAVE })).status).toBe(403);
    expect(h.testar).not.toHaveBeenCalled();
  });
});

describe("DELETE chave de IA da instalação", () => {
  it("apaga a linha, invalida e audita", async () => {
    const res = await remover("openai");
    expect(res.status).toBe(200);
    expect(h.apagarEq).toHaveBeenCalledWith("provider", "openai");
    expect(h.invalidar).toHaveBeenCalled();
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.chave_de_ia_removida" }));
  });
});
