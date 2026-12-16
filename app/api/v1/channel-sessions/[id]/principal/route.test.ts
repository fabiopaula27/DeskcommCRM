import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ mfaEmDivida: vi.fn(async () => false) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { audit } from "@/lib/audit";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

import { POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const CANAL = "22222222-2222-4222-8222-222222222222";
const USER = "99999999-9999-4999-8999-999999999999";
const ctx = { params: Promise.resolve({ id: CANAL }) };
const post = (body: unknown) =>
  new NextRequest(`http://localhost/api/v1/channel-sessions/${CANAL}/principal`, { method: "POST", body: JSON.stringify(body) });

const operacoes: Array<{ patch: Record<string, unknown>; filtros: Array<[string, unknown]> }> = [];
let canal: Record<string, unknown> | null;
let erroDoUpdate: { code: string } | null;

function adminFalso() {
  const filtros: Array<[string, unknown]> = [];
  let patch: Record<string, unknown> | null = null;
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.update = (p: Record<string, unknown>) => ((patch = p), q);
  q.eq = (c: string, v: unknown) => (filtros.push([c, v]), q);
  q.neq = (c: string, v: unknown) => (filtros.push([`neq:${c}`, v]), q);
  q.is = (c: string, v: unknown) => (filtros.push([`is:${c}`, v]), q);
  q.maybeSingle = async () => ({ data: canal, error: null });
  q.then = (res: (v: unknown) => void) => {
    if (patch) operacoes.push({ patch, filtros });
    const falha = patch?.is_principal === true ? erroDoUpdate : null;
    res({ data: null, error: falha });
  };
  return { from: () => q };
}

beforeEach(() => {
  vi.clearAllMocks();
  operacoes.length = 0;
  canal = { id: CANAL, archived_at: null };
  erroDoUpdate = null;
  vi.mocked(requireSupportWrite).mockResolvedValue(null as never);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG, role: "admin" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createAdminClient).mockImplementation(() => adminFalso() as never);
});

describe("POST channel-sessions/[id]/principal", () => {
  it("papel abaixo de admin -> 403", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as Awaited<ReturnType<typeof requireRole>>);
    const r = await POST(post({ principal: true }), ctx);
    expect(r.status).toBe(403);
    expect(vi.mocked(requireRole).mock.calls[0][0]).toBe("admin");
    expect(operacoes).toHaveLength(0);
  });

  it("body inválido -> 400", async () => {
    const r = await POST(post({ principal: "sim" }), ctx);
    expect(r.status).toBe(400);
    expect(operacoes).toHaveLength(0);
  });

  it("conexão de outra org / inexistente -> 404", async () => {
    canal = null;
    const r = await POST(post({ principal: true }), ctx);
    expect(r.status).toBe(404);
    expect(operacoes).toHaveLength(0);
  });

  it("arquivada -> 409 canal_arquivado", async () => {
    canal = { id: CANAL, archived_at: "2026-01-01" };
    const r = await POST(post({ principal: true }), ctx);
    expect(r.status).toBe(409);
    expect((await r.json()).error.code).toBe("canal_arquivado");
  });

  it("marcar desmarca as outras da org ANTES e depois marca esta; audita", async () => {
    const r = await POST(post({ principal: true }), ctx);
    expect(r.status).toBe(200);
    expect((await r.json()).data).toEqual({ id: CANAL, is_principal: true });
    expect(operacoes).toHaveLength(2);
    expect(operacoes[0].patch).toEqual({ is_principal: false });
    expect(operacoes[0].filtros).toContainEqual(["organization_id", ORG]);
    expect(operacoes[0].filtros).toContainEqual(["neq:id", CANAL]);
    expect(operacoes[1].patch).toEqual({ is_principal: true });
    expect(operacoes[1].filtros).toContainEqual(["organization_id", ORG]);
    expect(operacoes[1].filtros).toContainEqual(["id", CANAL]);
    expect(vi.mocked(audit).mock.calls[0][0]).toMatchObject({
      action: "channel.principal_changed", organizationId: ORG, resourceId: CANAL, metadata: { principal: true },
    });
  });

  it("desmarcar só desmarca esta", async () => {
    const r = await POST(post({ principal: false }), ctx);
    expect(r.status).toBe(200);
    expect(operacoes).toHaveLength(1);
    expect(operacoes[0].patch).toEqual({ is_principal: false });
    expect(operacoes[0].filtros).toContainEqual(["id", CANAL]);
  });

  it("corrida no índice único -> 409 principal_em_disputa", async () => {
    erroDoUpdate = { code: "23505" };
    const r = await POST(post({ principal: true }), ctx);
    expect(r.status).toBe(409);
    expect((await r.json()).error.code).toBe("principal_em_disputa");
  });
});
