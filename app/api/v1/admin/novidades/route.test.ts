import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  escrita: vi.fn(),
  leitura: vi.fn(),
  audit: vi.fn(),
  insertido: undefined as unknown,
  linha: { id: "n1", tipo: "funcao", titulo: "T", resumo: "R", itens: ["a"], created_at: "2026-12-18T00:00:00Z" },
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/server", () => ({ mfaEmDivida: async () => false, loadAuthUser: async () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>()),
  requirePlatformAdminEscrita: h.escrita,
  requirePlatformAdmin: h.leitura,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      insert: (v: unknown) => {
        h.insertido = v;
        return { select: () => ({ single: async () => ({ data: h.linha, error: null }) }) };
      },
      select: () => ({ order: () => ({ order: () => ({ limit: async () => ({ data: [h.linha], error: null }) }) }) }),
    }),
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));

import { EscritaDePlatformAdminNegada } from "@/lib/auth/requirePlatformAdmin";

import { GET, POST } from "./route";

const post = (corpo: unknown) =>
  new NextRequest("http://x/api/v1/admin/novidades", { method: "POST", body: JSON.stringify(corpo) });

beforeEach(() => {
  vi.clearAllMocks();
  h.escrita.mockResolvedValue({ user: { id: "u1" } });
  h.leitura.mockResolvedValue({ user: { id: "u1" } });
});

describe("POST /admin/novidades", () => {
  it("cria, devolve 201 e audita", async () => {
    const res = await POST(post({ tipo: "funcao", titulo: "T", resumo: "R", itens: "a\n\nb" }));
    expect(res.status).toBe(201);
    expect((await res.json()).data.id).toBe("n1");
    expect(h.insertido).toMatchObject({ itens: ["a", "b"], created_by: "u1" });
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "platform_admin.novidade_criada", actingAsPlatformAdmin: true, bypassedRls: true }),
    );
  });
  it("corpo inválido → 400 validation_failed", async () => {
    const res = await POST(post({ tipo: "outro" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("validation_failed");
    expect(h.audit).not.toHaveBeenCalled();
  });
  it("support_readonly → 403 forbidden_scope", async () => {
    h.escrita.mockRejectedValue(new EscritaDePlatformAdminNegada("forbidden_scope"));
    const res = await POST(post({ tipo: "funcao", titulo: "T", resumo: "R" }));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("forbidden_scope");
  });
});

describe("GET /admin/novidades", () => {
  it("lista", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect((await res.json()).data).toHaveLength(1);
  });
});
