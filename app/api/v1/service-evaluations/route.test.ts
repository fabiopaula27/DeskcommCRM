import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { createAdminClient } from "@/lib/supabase/admin";
import { ORG_ID, makeAdmin, mockPapel, type Op } from "../ai/system-agents/test-helpers";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const CONV = "33333333-3333-4333-8333-333333333333";
const OUTRA_ORG_LINHA = "44444444-4444-4444-8444-444444444444";
const USER = "11111111-1111-4111-8111-111111111111";
const CONTATO = "77777777-7777-4777-8777-777777777777";

const LINHA = {
  id: OUTRA_ORG_LINHA,
  system_agent_id: null,
  conversation_id: CONV,
  lead_id: null,
  contact_id: CONTATO,
  user_id: USER,
  nota_geral: "82.50",
  confianca: "0.90",
  perfis: ["atendimento"],
  created_at: "2026-12-22T10:00:00Z",
};

function admin(linhas: unknown[]) {
  const a = makeAdmin((op: Op) => {
    if (op.table === "service_evaluations") {
      const org = op.filters.find((f) => f[1] === "organization_id")?.[2];
      const dados = org === ORG_ID ? linhas : [];
      return { data: op.op === "select" && op.filters.some((f) => f[1] === "id") ? (dados[0] ?? null) : dados };
    }
    if (op.table === "user_organizations") return { data: [{ user_id: USER }] };
    if (op.table === "contacts") return { data: [{ id: CONTATO, name: "Maria" }] };
    return {};
  });
  (a.client as Record<string, unknown>).auth = {
    admin: { getUserById: async () => ({ data: { user: { user_metadata: { full_name: "Ana" } } } }) },
  };
  return a;
}

const get = (qs: string) => new NextRequest(`http://localhost/api/v1/service-evaluations${qs}`);

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/service-evaluations", () => {
  it("limit=500 → 400", async () => {
    mockPapel("viewer");
    vi.mocked(createAdminClient).mockReturnValue(admin([]).client as never);
    const { GET } = await import("./route");
    expect((await GET(get(`?conversation_id=${CONV}&limit=500`))).status).toBe(400);
  });

  it("from > to → 400", async () => {
    mockPapel("viewer");
    vi.mocked(createAdminClient).mockReturnValue(admin([]).client as never);
    const { GET } = await import("./route");
    const res = await GET(get("?from=2026-12-22T10:00:00Z&to=2026-12-21T10:00:00Z"));
    expect(res.status).toBe(400);
  });

  it("sem filtro de escopo ou período → 400", async () => {
    mockPapel("viewer");
    vi.mocked(createAdminClient).mockReturnValue(admin([]).client as never);
    const { GET } = await import("./route");
    expect((await GET(get(""))).status).toBe(400);
  });

  it("filtra pela organização da sessão e traz nomes", async () => {
    mockPapel("viewer");
    const a = admin([LINHA]);
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { GET } = await import("./route");
    const res = await GET(get(`?conversation_id=${CONV}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data[0]).toMatchObject({ user_nome: "Ana", contato_nome: "Maria", nota_geral: 82.5 });
    const op = a.ops.find((o) => o.table === "service_evaluations")!;
    expect(op.filters).toContainEqual(["eq", "organization_id", ORG_ID]);
    const m = a.ops.find((o) => o.table === "user_organizations")!;
    expect(m.filters).toContainEqual(["eq", "organization_id", ORG_ID]);
  });

  it("org sem avaliações → lista vazia", async () => {
    mockPapel("viewer");
    const a = makeAdmin(() => ({ data: [] }));
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { GET } = await import("./route");
    const body = await (await GET(get(`?conversation_id=${CONV}`))).json();
    expect(body.data).toEqual([]);
  });
});

describe("banco sem a migration 9135 (tabela inexistente)", () => {
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  const semTabela = [
    { code: "42P01", message: 'relation "service_evaluations" does not exist' },
    { code: "PGRST205", message: "Could not find the table 'public.service_evaluations' in the schema cache" },
    { message: "could not find the table" },
  ];

  it.each(semTabela)("lista → 200 vazia, has_more false (%o)", async (erro) => {
    mockPapel("viewer");
    vi.mocked(createAdminClient).mockReturnValue(makeAdmin(() => ({ error: erro })).client as never);
    const { GET } = await import("./route");
    const res = await GET(get(`?conversation_id=${CONV}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual([]);
    expect(body.meta.has_more).toBe(false);
  });

  it.each(semTabela)("detalhe → 404 (%o)", async (erro) => {
    mockPapel("viewer");
    vi.mocked(createAdminClient).mockReturnValue(makeAdmin(() => ({ error: erro })).client as never);
    const { GET } = await import("./[id]/route");
    expect((await GET(get(""), ctx(OUTRA_ORG_LINHA))).status).toBe(404);
  });

  it("outro erro continua 500", async () => {
    mockPapel("viewer");
    vi.mocked(createAdminClient).mockReturnValue(makeAdmin(() => ({ error: { code: "XX000", message: "boom" } })).client as never);
    const { GET } = await import("./route");
    expect((await GET(get(`?conversation_id=${CONV}`))).status).toBe(500);
  });
});

describe("GET /api/v1/service-evaluations/[id]", () => {
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

  it("devolve a avaliação da própria org", async () => {
    mockPapel("viewer");
    const a = admin([LINHA]);
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { GET } = await import("./[id]/route");
    const res = await GET(get(""), ctx(OUTRA_ORG_LINHA));
    expect(res.status).toBe(200);
    const op = a.ops.find((o) => o.table === "service_evaluations")!;
    expect(op.filters).toContainEqual(["eq", "organization_id", ORG_ID]);
  });

  it("avaliação inexistente/de outra org → 404", async () => {
    mockPapel("viewer");
    vi.mocked(createAdminClient).mockReturnValue(makeAdmin(() => ({ data: null })).client as never);
    const { GET } = await import("./[id]/route");
    expect((await GET(get(""), ctx(OUTRA_ORG_LINHA))).status).toBe(404);
  });

  it("id que não é uuid → 404", async () => {
    mockPapel("viewer");
    const { GET } = await import("./[id]/route");
    expect((await GET(get(""), ctx("x"))).status).toBe(404);
  });
});
