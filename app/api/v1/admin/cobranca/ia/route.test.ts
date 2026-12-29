import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  escrita: vi.fn(),
  ligada: true,
  gravar: vi.fn(),
  voltar: vi.fn(),
  audit: vi.fn(),
  chaves: { anthropic: true, openai: false } as Record<string, boolean>,
  modelos: [{ model_id: "claude-sonnet-4-6" }] as Array<{ model_id: string }>,
  atual: null as { provider: string; model: string } | null,
}));
vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>()),
  requirePlatformAdminEscrita: h.escrita,
}));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: async () => h.ligada }));
vi.mock("@/lib/instalacao/config", () => ({ gravarPelaTela: h.gravar, voltarAoAmbiente: h.voltar }));
vi.mock("@/lib/instalacao/ambiente", () => ({ lerAmbiente: () => ({ chavesDeProvedor: h.chaves }) }));
vi.mock("@/lib/ai/ia-padrao", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/ia-padrao")>()),
  lerIaPadrao: async () => h.atual,
}));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        then: (r: (v: unknown) => unknown) => r({ data: h.modelos, error: null }),
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));

import { EscritaDePlatformAdminNegada } from "@/lib/auth/requirePlatformAdmin";

import { DELETE, PUT } from "./route";

const salvar = (corpo: unknown) =>
  PUT(new NextRequest("http://localhost/api/v1/admin/cobranca/ia", { method: "PUT", body: JSON.stringify(corpo), headers: { "content-type": "application/json" } }));
const apagar = () => DELETE(new NextRequest("http://localhost/api/v1/admin/cobranca/ia", { method: "DELETE" }));

beforeEach(() => {
  vi.clearAllMocks();
  h.ligada = true;
  h.atual = null;
  h.modelos = [{ model_id: "claude-sonnet-4-6" }];
  h.escrita.mockResolvedValue({ user: { id: "dono" }, platformAdmin: { scope: "full" } });
  h.gravar.mockResolvedValue({ ok: true });
  h.voltar.mockResolvedValue({ ok: true });
});

describe("IA padrão das empresas", () => {
  it("⭐ grava provedor e modelo e audita de quanto para quanto", async () => {
    const res = await salvar({ provider: "anthropic", model: "claude-sonnet-4-6" });
    expect(res.status).toBe(200);
    expect(h.gravar).toHaveBeenCalledWith("IA_PADRAO_PROVEDOR", "anthropic", { ehSegredo: false, ator: "dono" });
    expect(h.gravar).toHaveBeenCalledWith("IA_PADRAO_MODELO", "claude-sonnet-4-6", { ehSegredo: false, ator: "dono" });
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "cobranca.ia_padrao_salva", metadata: { de: null, para: { provider: "anthropic", model: "claude-sonnet-4-6" } } }),
    );
  });

  it("provedor sem chave na instalação: 422, nada gravado", async () => {
    expect((await salvar({ provider: "openai", model: "gpt-5" })).status).toBe(422);
    expect(h.gravar).not.toHaveBeenCalled();
  });

  it("modelo fora do catálogo: 422, nada gravado", async () => {
    h.modelos = [];
    expect((await salvar({ provider: "anthropic", model: "inventado" })).status).toBe(422);
    expect(h.gravar).not.toHaveBeenCalled();
  });

  it("corpo com campo a mais: 422", async () => {
    expect((await salvar({ provider: "anthropic", model: "claude-sonnet-4-6", x: 1 })).status).toBe(422);
  });

  it("DELETE apaga as duas linhas e audita", async () => {
    h.atual = { provider: "anthropic", model: "claude-sonnet-4-6" };
    expect((await apagar()).status).toBe(200);
    expect(h.voltar).toHaveBeenCalledWith("IA_PADRAO_PROVEDOR");
    expect(h.voltar).toHaveBeenCalledWith("IA_PADRAO_MODELO");
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.ia_padrao_salva", metadata: { de: h.atual, para: null } }));
  });

  it("chave desligada: 404", async () => {
    h.ligada = false;
    expect((await salvar({ provider: "anthropic", model: "claude-sonnet-4-6" })).status).toBe(404);
  });

  it("acesso só de leitura: 403", async () => {
    h.escrita.mockRejectedValueOnce(new EscritaDePlatformAdminNegada("forbidden_scope", "somente leitura"));
    expect((await salvar({ provider: "anthropic", model: "claude-sonnet-4-6" })).status).toBe(403);
    expect(h.gravar).not.toHaveBeenCalled();
  });
});
