import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { audit } from "@/lib/audit";
import { gerarSugestoes } from "@/lib/relatorio-atendimento/sugestoes";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/ai/gateway-binding", () => ({ resolverModeloDoPonto: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/relatorio-atendimento/sugestoes", () => ({ gerarSugestoes: vi.fn() }));

const db = vi.hoisted(() => ({
  inserido: null as Record<string, unknown> | null,
  linhas: [] as unknown[],
  erroLeitura: null as unknown,
  erroInsert: null as unknown,
  erroSonda: null as unknown,
  eqs: [] as Array<[string, unknown]>,
  limites: [] as number[],
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => {
      if (t === "organizations") {
        const b = { select: () => b, eq: () => b, maybeSingle: async () => ({ data: { timezone: "UTC" } }) };
        return b;
      }
      const b: Record<string, unknown> = {};
      for (const k of ["select", "order"]) b[k] = () => b;
      b.eq = (c: string, v: unknown) => {
        db.eqs.push([c, v]);
        return b;
      };
      b.limit = async (n: number) => {
        db.limites.push(n);
        return n === 0 ? { data: [], error: db.erroSonda } : { data: db.linhas, error: db.erroLeitura };
      };
      b.insert = (row: Record<string, unknown>) => {
        db.inserido = row;
        return { select: () => ({ single: async () => (db.erroInsert ? { data: null, error: db.erroInsert } : { data: { id: "s1", ...row, created_at: "2026-12-23T00:00:00Z" }, error: null }) }) };
      };
      return b;
    },
  }),
}));

import { GET, POST } from "./route";

const ORG = "22222222-2222-4222-8222-222222222222";
const filtros = { from: "2026-11-08T00:00:00.000Z", to: "2026-11-15T00:00:00.000Z" };
const URL_ = "http://localhost/api/v1/reports/atendimento-v2/sugestoes";
const post = (b: unknown) => new NextRequest(URL_, { method: "POST", body: JSON.stringify(b) });
const get = (q: string) => new NextRequest(`${URL_}?${q}`);
const item = { titulo: "T", problema: "P", prova: "10 conversas", acao: "A", prioridade: "alta" };

beforeEach(() => {
  vi.clearAllMocks();
  db.inserido = null;
  db.linhas = [];
  db.erroLeitura = null;
  db.erroInsert = null;
  db.erroSonda = null;
  db.eqs = [];
  db.limites = [];
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: { id: "u1" }, org: { orgId: ORG, name: "O", role: "manager" } } as never);
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, count: 1, limit: 5, window_sec: 60 });
  vi.mocked(resolverModeloDoPonto).mockResolvedValue({ model: {}, modelId: "m1" } as never);
  vi.mocked(gerarSugestoes).mockResolvedValue({ ok: true, itens: [item] as never, inputTokens: 100, outputTokens: 40 });
});

describe("POST sugestoes", () => {
  it("grava (org da sessão, tokens) e audita", async () => {
    const res = await POST(post({ ...filtros, canal: "whatsapp" }));
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.data).toMatchObject({ id: "s1", itens: [item], modelo: "m1" });
    expect(j.meta.periodo).toEqual(filtros);
    expect(db.inserido).toMatchObject({ organization_id: ORG, filtros: { canal: "whatsapp" }, input_tokens: 100, output_tokens: 40, cost_usd_micros: null, created_by: "u1" });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "report.suggestions_generated", organizationId: ORG, resourceId: "s1" }));
    expect(vi.mocked(checkRateLimit).mock.calls[0]).toEqual(["relatorio-sugestoes:user:u1", 5, 60]);
  });
  it("viewer → 403", async () => {
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: fail("forbidden_role", "x", 403) } as never);
    expect((await POST(post(filtros))).status).toBe(403);
    expect(gerarSugestoes).not.toHaveBeenCalled();
  });
  it("sem credencial → 409 ia_sem_credencial, sem gastar cota", async () => {
    vi.mocked(resolverModeloDoPonto).mockResolvedValue(null as never);
    const res = await POST(post(filtros));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("ia_sem_credencial");
    expect(checkRateLimit).not.toHaveBeenCalled();
  });
  it("rate limit → 429", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({ allowed: false, count: 6, limit: 5, window_sec: 60 });
    const res = await POST(post(filtros));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
  });
  it("filtros inválidos → 400", async () => {
    expect((await POST(post({ from: filtros.to, to: filtros.from }))).status).toBe(400);
  });
  it("sem_sugestoes → 422, nada gravado", async () => {
    vi.mocked(gerarSugestoes).mockResolvedValue({ ok: false, erro: "sem_sugestoes" });
    const res = await POST(post(filtros));
    expect(res.status).toBe(422);
    expect(db.inserido).toBeNull();
  });
  it("tabela ausente na sonda → 409 sem chamar o modelo", async () => {
    db.erroSonda = { code: "42P01", message: "relation does not exist" };
    const res = await POST(post(filtros));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("relatorio_indisponivel");
    expect(gerarSugestoes).not.toHaveBeenCalled();
    expect(db.eqs).toContainEqual(["organization_id", ORG]);
  });
  it("dados indisponíveis → 409, erro de dados → 500", async () => {
    vi.mocked(gerarSugestoes).mockResolvedValue({ ok: false, erro: "indisponivel" });
    expect((await POST(post(filtros))).status).toBe(409);
    vi.mocked(gerarSugestoes).mockResolvedValue({ ok: false, erro: "erro_dados" });
    expect((await POST(post(filtros))).status).toBe(500);
    expect(audit).not.toHaveBeenCalled();
  });
  it("tabela ausente no insert → 409 migration 9136", async () => {
    db.erroInsert = { code: "42P01", message: "relation does not exist" };
    const res = await POST(post(filtros));
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("9136");
  });
});

describe("GET sugestoes", () => {
  it("filtra org, período e filtros no SQL, limit 1", async () => {
    db.linhas = [{ id: "b", filtros: { canal: "whatsapp" }, itens: [item], modelo: "m", created_at: "1" }];
    const res = await GET(get(`from=${filtros.from}&to=${filtros.to}&canal=whatsapp`));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ id: "b", itens: [item], modelo: "m", gerado_em: "1" });
    expect(db.eqs).toEqual([
      ["organization_id", ORG],
      ["periodo_from", filtros.from],
      ["periodo_to", filtros.to],
      ["filtros", JSON.stringify({ canal: "whatsapp" })],
    ]);
    expect(db.limites).toEqual([1]);
  });
  it("nenhuma → null", async () => {
    const res = await GET(get(`from=${filtros.from}&to=${filtros.to}`));
    expect((await res.json()).data).toBeNull();
  });
  it("tabela ausente → 409", async () => {
    db.erroLeitura = { code: "PGRST205", message: "could not find the table" };
    expect((await GET(get(`from=${filtros.from}&to=${filtros.to}`))).status).toBe(409);
  });
});
