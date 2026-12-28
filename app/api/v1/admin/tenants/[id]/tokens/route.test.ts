import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { argumentos, bancoFalso, operacao, type BancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({
  ator: "aaaaaaaa-0000-4000-8000-000000000001",
  escrita: vi.fn(),
  audit: vi.fn(),
  ligada: true,
  banco: undefined as unknown as BancoFalso,
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/server", () => ({ mfaEmDivida: async () => false, loadAuthUser: async () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>()),
  requirePlatformAdminEscrita: h.escrita,
}));
vi.mock("@/lib/instalacao/modulos", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/instalacao/modulos")>()),
  moduloLigado: async (_db: unknown, modulo: string) => modulo === "cobranca" && h.ligada,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.banco.cliente }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));

import { EscritaDePlatformAdminNegada } from "@/lib/auth/requirePlatformAdmin";

import { POST } from "./route";

const TENANT = "bbbbbbbb-0000-4000-8000-000000000001";
let orgExiste: boolean;
let escritaErro: Resposta | null;

function responder(c: Cadeia): Resposta {
  if (c.tabela === "organizations") return { data: orgExiste ? { id: TENANT, status: "active", suspended_kind: null } : null };
  if (operacao(c) === "insert") return escritaErro ?? { data: { id: "dddddddd-0000-4000-8000-000000000001" } };
  return {};
}

const ctx = (id = TENANT) => ({ params: Promise.resolve({ id }) });
const pedido = (body: unknown) =>
  new NextRequest(`http://localhost/api/v1/admin/tenants/${TENANT}/tokens`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
const escritas = () => h.banco.cadeias.filter((c) => c.tabela === "cobranca_tokens_extras");

beforeEach(() => {
  vi.clearAllMocks();
  h.ligada = true;
  orgExiste = true;
  escritaErro = null;
  h.escrita.mockResolvedValue({ user: { id: h.ator }, platformAdmin: { user_id: h.ator, scope: "full", mfa_required: false } });
  h.banco = bancoFalso(responder);
});

describe("POST /admin/tenants/[id]/tokens — crédito manual", () => {
  it("grava o crédito com origem admin, organization_id do PATH, e audita", async () => {
    const res = await POST(pedido({ quantidade: 2_500_000, motivo: "Cortesia do mês" }), ctx());
    expect(res.status).toBe(201);
    expect(argumentos(escritas()[0]!, "insert")?.[0]).toEqual({
      organization_id: TENANT, quantidade: 2_500_000, origem: "admin", motivo: "Cortesia do mês", criado_por: h.ator,
    });
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "cobranca.tokens_creditados", organizationId: TENANT, actorUserId: h.ator,
      metadata: { quantidade: 2_500_000, motivo: "Cortesia do mês" },
    }));
  });
  it("aceita exatamente o teto de 1e15", async () => {
    expect((await POST(pedido({ quantidade: 1e15, motivo: "Teto" }), ctx())).status).toBe(201);
  });

  it("aceita quantidade negativa (estorno)", async () => {
    expect((await POST(pedido({ quantidade: -1_000_000, motivo: "Estorno" }), ctx())).status).toBe(201);
    expect(argumentos(escritas()[0]!, "insert")?.[0]).toMatchObject({ quantidade: -1_000_000 });
  });
  it.each([
    ["sem motivo", { quantidade: 1_000_000 }],
    ["motivo em branco", { quantidade: 1_000_000, motivo: "   " }],
    ["quantidade zero", { quantidade: 0, motivo: "x" }],
    ["quantidade fracionada", { quantidade: 1.5, motivo: "x" }],
    ["quantidade acima do teto (1e15)", { quantidade: 1e15 + 1, motivo: "x" }],
    ["estorno abaixo do teto (-1e15)", { quantidade: -1e15 - 1, motivo: "x" }],
    ["campo extra (organization_id no corpo)", { quantidade: 1, motivo: "x", organization_id: TENANT }],
  ])("%s → 422, nada gravado", async (_n, corpo) => {
    const res = await POST(pedido(corpo), ctx());
    expect(res.status).toBe(422);
    expect(escritas()).toEqual([]);
    expect(h.audit).not.toHaveBeenCalled();
  });
  it("quem não é admin da instalação → 403, nada lido", async () => {
    h.escrita.mockRejectedValueOnce(new EscritaDePlatformAdminNegada("forbidden_scope", "somente leitura"));
    const res = await POST(pedido({ quantidade: 1, motivo: "x" }), ctx());
    expect(res.status).toBe(403);
    expect(h.banco.cadeias).toEqual([]);
  });
  it("chave desligada e id inválido → 404", async () => {
    h.ligada = false;
    expect((await POST(pedido({ quantidade: 1, motivo: "x" }), ctx())).status).toBe(404);
    h.ligada = true;
    expect((await POST(pedido({ quantidade: 1, motivo: "x" }), ctx("x"))).status).toBe(404);
    expect(h.banco.cadeias).toEqual([]);
  });
  it("empresa inexistente → 404; falha do insert → 500 sem audit", async () => {
    orgExiste = false;
    expect((await POST(pedido({ quantidade: 1, motivo: "x" }), ctx())).status).toBe(404);
    orgExiste = true;
    escritaErro = { error: { code: "XX000", message: "boom" } };
    expect((await POST(pedido({ quantidade: 1, motivo: "x" }), ctx())).status).toBe(500);
    expect(h.audit).not.toHaveBeenCalled();
  });
});
