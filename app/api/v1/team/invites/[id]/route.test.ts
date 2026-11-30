import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ID = "11111111-1111-4111-8111-111111111111";
let linha: Record<string, unknown> | null = null;
const filtrosDoDelete: [string, unknown][] = [];
let apagou = false;

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, user: { id: "u1", idioma: "pt-BR" }, org: { orgId: "orgA" } }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => {
        const q = { eq: () => q, maybeSingle: async () => ({ data: linha, error: null }) };
        return q;
      },
      delete: () => {
        apagou = true;
        const q = {
          eq: (c: string, v: unknown) => (filtrosDoDelete.push([c, v]), q),
          not: async () => ({ error: null }),
        };
        return q;
      },
    }),
  }),
}));

import { DELETE } from "./route";

const chamar = (id = ID) => DELETE(new NextRequest(`https://x/api/v1/team/invites/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  linha = null;
  apagou = false;
  filtrosDoDelete.length = 0;
});

describe("DELETE /api/v1/team/invites/[id]", () => {
  it("convite revogado é apagado, sempre dentro da empresa", async () => {
    linha = { id: ID, email: "c@x.com", role: "agent", revoked_at: "2026-11-26" };
    const r = await chamar();
    expect(r.status).toBe(200);
    expect(apagou).toBe(true);
    expect(filtrosDoDelete).toContainEqual(["organization_id", "orgA"]);
  });

  it("convite pendente ou aceito não é apagado (409)", async () => {
    linha = { id: ID, email: "c@x.com", role: "agent", revoked_at: null };
    const r = await chamar();
    expect(r.status).toBe(409);
    expect(apagou).toBe(false);
  });

  it("convite de outra empresa ou inexistente: 404; id torto: 400", async () => {
    expect((await chamar()).status).toBe(404);
    expect((await chamar("nao-e-uuid")).status).toBe(400);
    expect(apagou).toBe(false);
  });
});
