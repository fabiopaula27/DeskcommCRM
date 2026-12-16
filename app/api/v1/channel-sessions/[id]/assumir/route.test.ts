import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ mfaEmDivida: vi.fn(async () => false) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/channels/transferir-servicos", () => ({ transferirServicos: vi.fn() }));

import { requireSupportWrite } from "@/lib/impersonate/support";
import { requireRole } from "@/lib/auth/require-role";
import { mfaEmDivida } from "@/lib/auth/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { transferirServicos } from "@/lib/channels/transferir-servicos";

import { GET, POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const NOVO = "22222222-2222-4222-8222-222222222222";
const VELHO = "33333333-3333-4333-8333-333333333333";
const USER = "99999999-9999-4999-8999-999999999999";
const ctx = { params: Promise.resolve({ id: NOVO }) };
const post = (body: unknown) =>
  new NextRequest(`http://localhost/api/v1/channel-sessions/${NOVO}/assumir`, { method: "POST", body: JSON.stringify(body) });

const filtros: Array<[string, unknown]> = [];
let linhas: Array<Record<string, unknown>> = [];
function adminFalso() {
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = (c: string, v: unknown) => (filtros.push([c, v]), q);
  q.is = (c: string, v: unknown) => (filtros.push([`is:${c}`, v]), q);
  q.not = (c: string, _o: string, v: unknown) => (filtros.push([`not:${c}`, v]), q);
  q.neq = (c: string, v: unknown) => (filtros.push([`neq:${c}`, v]), q);
  q.in = () => q;
  q.is = (c: string, v: unknown) => (filtros.push([`is:${c}`, v]), q);
  q.order = () => q;
  q.limit = (n: number) => (filtros.push(["limit", n]), q);
  q.maybeSingle = async () => ({ data: linhas[0] ?? null, error: null });
  q.then = (res: (v: unknown) => void) => res({ data: linhas, error: null });
  return { from: () => q };
}

beforeEach(() => {
  vi.clearAllMocks();
  filtros.length = 0;
  linhas = [];
  vi.mocked(requireSupportWrite).mockResolvedValue(null as never);
  vi.mocked(mfaEmDivida).mockResolvedValue(false);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG, role: "admin" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createAdminClient).mockImplementation(() => adminFalso() as never);
});

describe("POST channel-sessions/[id]/assumir", () => {
  it("exige admin e recusa quando o papel é menor", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as Awaited<ReturnType<typeof requireRole>>);
    const r = await POST(post({ de: VELHO }), ctx);
    expect(r.status).toBe(403);
    expect(vi.mocked(requireRole).mock.calls[0][0]).toBe("admin");
    expect(transferirServicos).not.toHaveBeenCalled();
  });

  it("guarda de suporte vem antes do efeito", async () => {
    vi.mocked(requireSupportWrite).mockResolvedValue(new Response(null, { status: 403 }) as never);
    const r = await POST(post({ de: VELHO }), ctx);
    expect(r.status).toBe(403);
    expect(transferirServicos).not.toHaveBeenCalled();
  });

  it("body inválido -> 400", async () => {
    const r = await POST(post({ de: "nao-e-uuid" }), ctx);
    expect(r.status).toBe(400);
    expect(transferirServicos).not.toHaveBeenCalled();
  });

  it("sucesso: org vem da sessão e devolve contagens", async () => {
    vi.mocked(transferirServicos).mockResolvedValue({ ok: true, contagens: { conversations: 3 } });
    const r = await POST(post({ de: VELHO, org: "outra", organization_id: "x" }), ctx);
    expect(r.status).toBe(200);
    expect((await r.json()).data).toEqual({ contagens: { conversations: 3 } });
    expect(vi.mocked(transferirServicos).mock.calls[0][1]).toMatchObject({
      orgId: ORG, de: VELHO, para: NOVO, actorUserId: USER,
    });
  });

  it.each([
    ["canal_de_outra_org", 404, "not_found"],
    ["origem_nao_arquivada", 409, "origem_nao_arquivada"],
    ["destino_arquivado", 409, "destino_arquivado"],
    ["mesmo_canal", 409, "mesmo_canal"],
    ["boom", 500, "internal_error"],
  ])("motivo %s -> %i", async (motivo, status, code) => {
    vi.mocked(transferirServicos).mockResolvedValue({ ok: false, motivo });
    const r = await POST(post({ de: VELHO }), ctx);
    expect(r.status).toBe(status);
    expect((await r.json()).error.code).toBe(code);
  });
});

describe("GET channel-sessions/[id]/assumir", () => {
  it("lista arquivadas da org com telefone, filtrando pela org da sessão", async () => {
    linhas = [{ id: VELHO, phone_number: "5516999990000", display_name: "Loja" }];
    const r = await GET(new NextRequest("http://localhost/x"), ctx);
    expect(r.status).toBe(200);
    expect((await r.json()).data).toEqual({
      assumiveis: [{ id: VELHO, phone_number: "5516999990000", label: "Loja" }],
    });
    expect(filtros).toContainEqual(["organization_id", ORG]);
    expect(filtros).toContainEqual(["limit", 20]);
  });

  it("não oferece de novo conexão cujos serviços já foram transferidos", async () => {
    linhas = [];
    await GET(new NextRequest("http://localhost/x"), ctx);
    expect(filtros).toContainEqual(["is:metadata->>servicos_transferidos_para", null]);
  });

  it("sem apelido, o rótulo é o telefone", async () => {
    linhas = [{ id: VELHO, phone_number: "5516999990000", display_name: null }];
    const r = await GET(new NextRequest("http://localhost/x"), ctx);
    expect((await r.json()).data.assumiveis[0].label).toBe("5516999990000");
  });
});
