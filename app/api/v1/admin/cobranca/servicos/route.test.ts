import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { argumentos, bancoFalso, operacao, type BancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({
  ator: "aaaaaaaa-0000-4000-8000-000000000001",
  escrita: vi.fn(),
  leitura: vi.fn(),
  suporte: vi.fn(),
  audit: vi.fn(),
  banco: undefined as unknown as BancoFalso,
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: h.suporte }));
vi.mock("@/lib/auth/server", () => ({ mfaEmDivida: async () => false, loadAuthUser: async () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>()),
  requirePlatformAdminEscrita: h.escrita,
  requirePlatformAdmin: h.leitura,
}));
vi.mock("@/lib/instalacao/modulos", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/instalacao/modulos")>()),
  moduloLigado: async () => true,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.banco.cliente }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));

import { NextResponse } from "next/server";

import { listarServicosVisiveis } from "@/lib/cobranca/servicos/catalogo";

import { DELETE, PATCH } from "./[id]/route";
import { POST } from "./route";

const ID = "cccccccc-0000-4000-8000-000000000001";
const ORG = "dddddddd-0000-4000-8000-000000000001";
const CORPO = { nome: "Pacote de tokens", descricao: "texto livre", preco_cents: 4990, cobranca: "unica", parcelas_max: 3, efeito: "tokens", tokens_quantidade: 1_000_000 };
const SERVICO = { id: ID, ...CORPO, currency: "BRL", organizacao_alvo: null, arquivado_em: null, created_at: "2026-12-29T00:00:00Z" };
const pedido = (metodo: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/v1/admin/cobranca/servicos${metodo === "POST" ? "" : `/${ID}`}`, {
    method: metodo, body: body === undefined ? undefined : JSON.stringify(body), headers: { "content-type": "application/json" },
  });
const params = { params: Promise.resolve({ id: ID }) };

let responder: (c: Cadeia) => Resposta;
beforeEach(() => {
  vi.clearAllMocks();
  h.suporte.mockResolvedValue(null);
  h.escrita.mockResolvedValue({ user: { id: h.ator }, platformAdmin: { user_id: h.ator, scope: "full", mfa_required: false } });
  h.leitura.mockResolvedValue({ user: { id: h.ator }, platformAdmin: { user_id: h.ator, scope: "full", mfa_required: false } });
  responder = () => ({ data: SERVICO });
  h.banco = bancoFalso((c) => responder(c));
});

describe("POST /api/v1/admin/cobranca/servicos", () => {
  it("POST válido cria com quem criou e audita cobranca.servico_criado, sem a descrição livre", async () => {
    const res = await POST(pedido("POST", CORPO));
    expect(res.status).toBe(201);
    const [insercao] = h.banco.cadeias;
    expect(insercao!.tabela).toBe("cobranca_servicos");
    expect(argumentos(insercao!, "insert")?.[0]).toMatchObject({ nome: "Pacote de tokens", criado_por: h.ator, parcelas_max: 3 });
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.servico_criado", resourceId: ID }));
    expect(JSON.stringify(h.audit.mock.calls[0])).not.toContain("texto livre");
  });

  it("POST sem platform admin responde 403 e não grava", async () => {
    h.escrita.mockRejectedValueOnce(new Error("NEXT_REDIRECT"));
    const res = await POST(pedido("POST", CORPO));
    expect(res.status).toBe(403);
    expect(h.banco.cadeias).toEqual([]);
  });

  it("POST em suporte somente-leitura é barrado por requireSupportWrite", async () => {
    h.suporte.mockResolvedValueOnce(NextResponse.json({ error: { code: "support_readonly" } }, { status: 403 }));
    const res = await POST(pedido("POST", CORPO));
    expect(res.status).toBe(403);
    expect(h.escrita).not.toHaveBeenCalled();
    expect(h.banco.cadeias).toEqual([]);
  });

  it("tokens sem quantidade → 400, nada gravado", async () => {
    expect((await POST(pedido("POST", { ...CORPO, tokens_quantidade: null }))).status).toBe(400);
    expect(h.banco.cadeias).toEqual([]);
  });
});

describe("PATCH/DELETE /api/v1/admin/cobranca/servicos/[id]", () => {
  it("PATCH muda efeito de serviço com contratações → 409 servico_com_contratacoes", async () => {
    responder = (c) => (c.tabela === "cobranca_servicos_contratacoes" ? { count: 2 } : { data: SERVICO });
    const res = await PATCH(pedido("PATCH", { efeito: "outro" }), params);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("servico_com_contratacoes");
    expect(h.banco.cadeias.some((c) => operacao(c) === "update")).toBe(false);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("PATCH do preço sem contratações grava e audita", async () => {
    const res = await PATCH(pedido("PATCH", { preco_cents: 5990 }), params);
    expect(res.status).toBe(200);
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.servico_editado" }));
  });

  it("DELETE arquiva e o serviço some de listarServicosVisiveis", async () => {
    const arquivados = new Set<string>();
    responder = (c) => {
      if (operacao(c) === "update") {
        arquivados.add(ID);
        return { data: [{ id: ID }] };
      }
      return { data: arquivados.has(ID) ? [{ ...SERVICO, arquivado_em: "2026-12-29T01:00:00Z" }] : [SERVICO] };
    };
    expect(await listarServicosVisiveis(h.banco.cliente as never, ORG)).toHaveLength(1);
    const res = await DELETE(pedido("DELETE"), params);
    expect(res.status).toBe(200);
    expect(argumentos(h.banco.cadeias.find((c) => operacao(c) === "update")!, "update")?.[0]).toHaveProperty("arquivado_em");
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.servico_arquivado" }));
    expect(await listarServicosVisiveis(h.banco.cliente as never, ORG)).toHaveLength(0);
  });
});
