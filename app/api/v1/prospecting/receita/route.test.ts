import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  role: vi.fn(),
  audit: vi.fn(),
  estado: vi.fn(),
  criar: vi.fn(),
  listar: vi.fn(),
  contar: vi.fn(),
  query: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({ query: h.query }) }));
vi.mock("@/lib/prospecting/receita/config", async (orig) => ({
  ...(await orig<typeof import("@/lib/prospecting/receita/config")>()),
  lerEstadoConfigReceita: h.estado,
}));
vi.mock("@/lib/prospecting/receita/busca", async (orig) => ({
  ...(await orig<typeof import("@/lib/prospecting/receita/busca")>()),
  criarBuscaReceita: h.criar,
}));
vi.mock("@/lib/prospecting/receita/cliente", async (orig) => ({
  ...(await orig<typeof import("@/lib/prospecting/receita/cliente")>()),
  criarClienteReceita: () => ({ listarEmpresas: h.listar, contarEmpresas: h.contar }),
}));

import { GET, POST } from "./route";
import { POST as PREVIA } from "./previa/route";
import { POST as CONTAGEM } from "./[id]/contagem/route";
import { ReceitaApiError } from "@/lib/prospecting/receita/cliente";

const ORG = "11111111-1111-4111-8111-111111111111";
const KEY = "9b2e7c1a-1d4f-4c8e-9a6b-2f3d4e5a6b7c";
const ENTRADA = {
  name: "Padarias SP",
  niche: "Padarias",
  filtros: { uf: ["SP"] },
  agendamento: {
    limite_diario: 50,
    intervalo_segundos: 600,
    hora_inicio: "08:00",
    hora_fim: "18:00",
    fuso: "America/Sao_Paulo",
    dias: [1, 2, 3, 4, 5],
    semanas: 2,
  },
  enriquecimento: { dados_socios: true, apenas_socio_admin: true, verificar_whatsapp: true, permitir_duplicados: false },
};

const req = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${url}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  h.role.mockReset().mockResolvedValue({ ok: true, user: { id: "u-1" }, org: { orgId: ORG } });
  h.audit.mockReset();
  h.estado.mockReset().mockResolvedValue({ estado: "ok", baseUrl: "https://r.exemplo.com", apiKey: "chave-1234567" });
  h.criar.mockReset().mockResolvedValue({
    campaign: { id: "camp-1", name: "Padarias SP", status: "draft", search: {}, created_at: "2026-12-10T00:00:00Z" },
    repetida: false,
  });
  h.contar.mockReset().mockResolvedValue(3420);
  h.listar.mockReset().mockResolvedValue({ empresas: [], proximo: null });
  h.query.mockReset().mockResolvedValue({ rows: [] });
});

describe("POST /api/v1/prospecting/receita", () => {
  it("agent recebe 403 e nada é criado", async () => {
    h.role.mockResolvedValue({ ok: false, response: NextResponse.json({ error: { code: "forbidden_role" } }, { status: 403 }) });
    expect((await POST(req("/api/v1/prospecting/receita", ENTRADA))).status).toBe(403);
    expect((await PREVIA(req("/api/v1/prospecting/receita/previa", { filtros: {} }))).status).toBe(403);
    expect((await GET()).status).toBe(403);
    expect(h.criar).not.toHaveBeenCalled();
    expect(h.listar).not.toHaveBeenCalled();
  });

  it("sem integração → 409 receita_nao_configurada", async () => {
    h.estado.mockResolvedValue({ estado: "ausente" });
    const res = await POST(req("/api/v1/prospecting/receita", ENTRADA));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("receita_nao_configurada");
    const p = await PREVIA(req("/api/v1/prospecting/receita/previa", { filtros: {} }));
    expect(p.status).toBe(409);
    expect(h.criar).not.toHaveBeenCalled();
  });

  it("filtros inválidos → 422", async () => {
    const res = await POST(req("/api/v1/prospecting/receita", { ...ENTRADA, filtros: { uf: ["XX9"] } }));
    expect(res.status).toBe(422);
    const extra = await POST(req("/api/v1/prospecting/receita", { ...ENTRADA, organization_id: ORG }));
    expect(extra.status).toBe(422);
    const p = await PREVIA(req("/api/v1/prospecting/receita/previa", { filtros: { porte: "GIGANTE" } }));
    expect(p.status).toBe(422);
    expect(h.criar).not.toHaveBeenCalled();
  });

  it("cria com a Idempotency-Key como request_id e audita", async () => {
    const res = await POST(req("/api/v1/prospecting/receita", ENTRADA, { "Idempotency-Key": KEY }));
    expect(res.status).toBe(201);
    expect((await res.json()).data.campaign_id).toBe("camp-1");
    expect(h.criar).toHaveBeenCalledWith(expect.anything(), ORG, KEY, "u-1", expect.objectContaining({ name: "Padarias SP" }));
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ORG, resourceId: "camp-1" }));
  });

  it("repetição idempotente não audita de novo", async () => {
    h.criar.mockResolvedValue({ campaign: { id: "camp-1", name: "x", status: "draft", search: {} }, repetida: true });
    const res = await POST(req("/api/v1/prospecting/receita", ENTRADA, { "Idempotency-Key": KEY }));
    expect(res.status).toBe(201);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("Idempotency-Key que não é uuid → 422", async () => {
    const res = await POST(req("/api/v1/prospecting/receita", ENTRADA, { "Idempotency-Key": "abc" }));
    expect(res.status).toBe(422);
  });

  it("GET lista só buscas da Receita da organização da sessão", async () => {
    h.query.mockResolvedValue({ rows: [{ id: "camp-1" }] });
    const res = await GET();
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual([{ id: "camp-1" }]);
    const [sql, params] = h.query.mock.calls[0]!;
    expect(sql).toContain("search->>'origem'='receita'");
    expect(params).toEqual([ORG]);
  });
});

describe("POST /api/v1/prospecting/receita/previa", () => {
  it("amostra de 10, sem gravar nada", async () => {
    h.listar.mockResolvedValue({
      empresas: [{ cnpj: "12345678000190", razao_social: "Padaria X", nome_fantasia: null, uf: "SP", municipio: 7107 }],
      proximo: "12345678000190",
    });
    const res = await PREVIA(req("/api/v1/prospecting/receita/previa", { filtros: { uf: ["SP"] } }));
    expect(res.status).toBe(200);
    const corpo = (await res.json()).data;
    expect(corpo.amostra).toHaveLength(1);
    expect(corpo.tem_mais).toBe(true);
    expect(h.listar).toHaveBeenCalledWith(expect.objectContaining({ uf: ["SP"] }), null, 10);
    expect(h.query).not.toHaveBeenCalled();
    expect(h.criar).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("chave recusada → 422 receita_auth", async () => {
    h.listar.mockRejectedValue(new ReceitaApiError("x", "auth", 401));
    const res = await PREVIA(req("/api/v1/prospecting/receita/previa", { filtros: {} }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("receita_auth");
  });
});


describe("contagem aproximada", () => {
  const CAMP = "22222222-2222-4222-8222-222222222222";
  const ctx = { params: Promise.resolve({ id: CAMP }) };

  it("ao salvar, conta e devolve a contagem gravada em search.contagem", async () => {
    const res = await POST(req("/api/v1/prospecting/receita", ENTRADA, { "Idempotency-Key": KEY }));
    expect(res.status).toBe(201);
    expect((await res.json()).data.contagem.total).toBe(3420);
    const u = h.query.mock.calls.find((c) => String(c[0]).includes("jsonb_set"));
    expect(u?.[1]?.slice(0, 2)).toEqual([ORG, "camp-1"]);
  });

  it("API sem a rota (404) não impede salvar: 201 e contagem null", async () => {
    h.contar.mockRejectedValue(new ReceitaApiError("x", "not_found", 404));
    const res = await POST(req("/api/v1/prospecting/receita", ENTRADA, { "Idempotency-Key": KEY }));
    expect(res.status).toBe(201);
    expect((await res.json()).data.contagem).toBeNull();
  });

  it("Atualizar contagem: só campanha Receita da organização da sessão; audita quando gravou", async () => {
    h.query.mockImplementation(async (sql: string) =>
      sql.startsWith("select") ? { rows: [{ id: CAMP, search: { origem: "receita", filtros: { uf: ["SP"] } } }] } : { rows: [] },
    );
    const res = await CONTAGEM(req(`/api/v1/prospecting/receita/${CAMP}/contagem`, {}), ctx);
    expect(res.status).toBe(200);
    expect((await res.json()).data.contagem.total).toBe(3420);
    const sel = h.query.mock.calls.find((c) => String(c[0]).startsWith("select"))!;
    expect(sel[1]).toEqual([ORG, CAMP]);
    expect(h.audit).toHaveBeenCalledTimes(1);
  });

  it("Atualizar contagem: campanha alheia → 404; API fora → 200 com null, sem auditoria", async () => {
    h.query.mockResolvedValue({ rows: [] });
    expect((await CONTAGEM(req(`/api/v1/prospecting/receita/${CAMP}/contagem`, {}), ctx)).status).toBe(404);
    h.query.mockImplementation(async (sql: string) =>
      sql.startsWith("select") ? { rows: [{ id: CAMP, search: { origem: "receita", filtros: {} } }] } : { rows: [] },
    );
    h.contar.mockRejectedValue(new Error("rede"));
    const res = await CONTAGEM(req(`/api/v1/prospecting/receita/${CAMP}/contagem`, {}), ctx);
    expect(res.status).toBe(200);
    expect((await res.json()).data.contagem).toBeNull();
    expect(h.audit).not.toHaveBeenCalled();
  });
});
