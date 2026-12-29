import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  papel: vi.fn(),
  contratar: vi.fn(),
  audit: vi.fn(),
  taxaOk: true,
  recibos: new Map<string, { hash: string; resposta: unknown; status: number }>(),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.papel }));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: async () => true }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: h.taxaOk }) }));
vi.mock("@/lib/cobranca/servicos/contratar", () => ({ contratarServico: h.contratar }));
// O recibo de lib/api/idempotency.ts em memória: mesma chave + mesmo corpo → replay.
vi.mock("@/lib/api/idempotency", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api/idempotency")>();
  return {
    ...real,
    comIdempotencia: async (e: { organizationId: string; endpoint: string; chave: string; corpo: unknown; executar: () => Promise<{ resposta: unknown; status: number }> }) => {
      const id = `${e.organizationId}|${e.endpoint}|${e.chave}`;
      const hash = JSON.stringify(e.corpo);
      const antes = h.recibos.get(id);
      if (antes) return antes.hash === hash ? { tipo: "replay", resposta: antes.resposta, status: antes.status } : { tipo: "conflito" };
      const r = await e.executar();
      h.recibos.set(id, { hash, ...r });
      return { tipo: "executou", ...r };
    },
  };
});

import { POST } from "./route";

const ORG = "ffffffff-0000-4000-8000-000000000001";
const SERVICO = "eeeeeeee-0000-4000-8000-000000000001";
const CHAVE = "3f1c2d4e-0000-4000-8000-000000000001";
const contratar = (corpo: unknown = { parcelas: 1 }, chave: string | null = CHAVE) =>
  POST(
    new NextRequest(`http://localhost/api/v1/cobranca/servicos/${SERVICO}/contratar`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(chave ? { "Idempotency-Key": chave } : {}) },
      body: JSON.stringify(corpo),
    }),
    { params: Promise.resolve({ id: SERVICO }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  h.recibos.clear();
  h.taxaOk = true;
  h.papel.mockResolvedValue({ ok: true, user: { id: "u-1" }, org: { orgId: ORG } });
  h.contratar.mockResolvedValue({ ok: true, contratacaoId: "c-1", url: "https://pay/1" });
});

describe("POST /api/v1/cobranca/servicos/[id]/contratar", () => {
  it("sem Idempotency-Key → 400 e nada é contratado", async () => {
    expect((await contratar({ parcelas: 1 }, null)).status).toBe(400);
    expect(h.contratar).not.toHaveBeenCalled();
  });

  it("repetida devolve a mesma url sem 2º pagamento", async () => {
    const a = await contratar();
    const b = await contratar();
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect((await a.json()).data).toEqual({ contratacao_id: "c-1", url: "https://pay/1" });
    expect((await b.json()).data).toEqual({ contratacao_id: "c-1", url: "https://pay/1" });
    expect(h.contratar).toHaveBeenCalledTimes(1);
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.servico_contratado", organizationId: ORG }));
  });

  it("a org vem da sessão, nunca do corpo (campo extra é recusado)", async () => {
    expect((await contratar({ parcelas: 1, organization_id: "x" })).status).toBe(400);
    await contratar();
    expect(h.contratar.mock.calls[0]![1]).toMatchObject({ orgId: ORG, servicoId: SERVICO, chaveIdempotencia: CHAVE });
  });

  it("membro agent → 403", async () => {
    h.papel.mockResolvedValueOnce({ ok: false, response: NextResponse.json({ error: { code: "forbidden" } }, { status: 403 }) });
    expect((await contratar()).status).toBe(403);
    expect(h.contratar).not.toHaveBeenCalled();
  });

  it("serviço de outra org → 404 not_found; sem provedor → 409 cobranca_nao_configurada", async () => {
    h.contratar.mockResolvedValueOnce({ ok: false, codigo: "not_found" });
    const r = await contratar();
    expect(r.status).toBe(404);
    expect((await r.json()).error.code).toBe("not_found");
    h.contratar.mockResolvedValueOnce({ ok: false, codigo: "cobranca_nao_configurada" });
    const s = await contratar({ parcelas: 1 }, "3f1c2d4e-0000-4000-8000-000000000002");
    expect(s.status).toBe(409);
    expect((await s.json()).error.code).toBe("cobranca_nao_configurada");
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("acima do limite por org → 429 com Retry-After", async () => {
    h.taxaOk = false;
    const r = await contratar();
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBe("60");
  });

  it("falha interna → 500 SEM recibo: a mesma chave tenta de novo (não força chave nova e 2ª cobrança)", async () => {
    h.contratar.mockRejectedValueOnce(new Error("banco caiu"));
    expect((await contratar()).status).toBe(500);
    const r = await contratar();
    expect(r.status).toBe(201);
    expect(h.contratar).toHaveBeenCalledTimes(2);
  });

  it("já contratado → 409 com o link da cobrança viva", async () => {
    h.contratar.mockResolvedValueOnce({ ok: false, codigo: "ja_contratado", url: "https://pay/viva" });
    const r = await contratar();
    expect(r.status).toBe(409);
    const corpo = await r.json();
    expect(corpo.error.code).toBe("ja_contratado");
    expect(corpo.error.details).toEqual({ url: "https://pay/viva" });
  });
});
