import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/users/nome-do-atendente", () => ({
  nomesDosAtendentes: vi.fn(async () => new Map([["u-a", "Ana"]])),
}));

import { GET as atendentes } from "./atendentes/route";
import { GET as canais } from "./canais/route";
import { GET as visaoGeral } from "./visao-geral/route";

const ORG = "22222222-2222-4222-8222-222222222222";
const Q = "?from=2026-11-08T00:00:00.000Z&to=2026-11-15T00:00:00.000Z";
const url = (b: string, q = Q) => new NextRequest(`http://localhost/api/v1/reports/atendimento-v2/${b}${q}`);

let rpc: ReturnType<typeof vi.fn>;
function admin(resposta: { data: unknown; error: unknown }, agentes: unknown[] = []) {
  rpc = vi.fn(async () => resposta);
  const org = { data: { timezone: "America/Sao_Paulo" }, error: null };
  const b = {
    select: () => b, eq: () => b, limit: () => b, maybeSingle: async () => org,
    then: (r: (v: unknown) => unknown) => r({ data: agentes, error: null }),
  };
  vi.mocked(createAdminClient).mockReturnValue({ from: () => b, rpc } as never);
}
function autorizar() {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true, user: { id: "u1" }, org: { orgId: ORG, name: "Org", role: "manager" },
  } as never);
}

beforeEach(() => vi.clearAllMocks());

describe.each([
  ["visao-geral", visaoGeral],
  ["atendentes", atendentes],
  ["canais", canais],
])("GET atendimento-v2/%s", (nome, GET) => {
  it("viewer/agent → 403 e não consulta o banco", async () => {
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: fail("forbidden_role", "x", 403) } as never);
    admin({ data: [], error: null });
    expect((await GET(url(nome))).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("to < from → 400", async () => {
    autorizar(); admin({ data: [], error: null });
    const res = await GET(url(nome, "?from=2026-11-15T00:00:00Z&to=2026-11-08T00:00:00Z"));
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("função ausente → 200 indisponivel", async () => {
    autorizar(); admin({ data: null, error: { code: "PGRST202" } });
    const res = await GET(url(nome));
    expect(res.status).toBe(200);
    const c = await res.json();
    expect(c.data).toBeNull();
    expect(c.meta.indisponivel).toBe(true);
  });
  it("erro de banco → 500", async () => {
    autorizar(); admin({ data: null, error: { code: "XX000" } });
    expect((await GET(url(nome))).status).toBe(500);
  });
  it("usa a org da sessão (ignora org_id da query) e devolve meta", async () => {
    autorizar(); admin({ data: nome === "visao-geral" ? {} : [], error: null });
    const res = await GET(url(nome, `${Q}&organization_id=outra&canal=instagram`));
    const c = await res.json();
    expect(rpc.mock.calls.every((x) => x[1].p_org === ORG)).toBe(true);
    expect(c.meta.fuso).toBe("America/Sao_Paulo");
    expect(c.meta.periodo).toEqual({ from: "2026-11-08T00:00:00.000Z", to: "2026-11-15T00:00:00.000Z" });
    expect(c.meta.filtros).toEqual({ canal: "instagram" });
    expect(typeof c.meta.atualizado_em).toBe("string");
  });
});

describe("blocos específicos", () => {
  it("visao-geral chama a RPC 2× (atual e anterior)", async () => {
    autorizar(); admin({ data: { conversas_unicas: 3 }, error: null });
    const c = await (await visaoGeral(url("visao-geral"))).json();
    expect(rpc).toHaveBeenCalledTimes(2);
    const periodos = rpc.mock.calls.map((x) => [x[1].p_from, x[1].p_to]);
    expect(periodos).toContainEqual(["2026-11-08T00:00:00.000Z", "2026-11-15T00:00:00.000Z"]);
    expect(periodos).toContainEqual(["2026-11-01T00:00:00.000Z", "2026-11-08T00:00:00.000Z"]);
    expect(c.data).toEqual({
      atual: { conversas_unicas: 3 },
      anterior: { conversas_unicas: 3 },
      agente_atendimento_ativo: false,
    });
  });
  it("visao-geral: agente_atendimento_ativo true quando há agente ligado", async () => {
    autorizar(); admin({ data: {}, error: null }, [{ id: "ag" }]);
    const c = await (await visaoGeral(url("visao-geral"))).json();
    expect(c.data.agente_atendimento_ativo).toBe(true);
  });
  it("atendentes: linha do celular vai com nome nulo e origem", async () => {
    autorizar();
    admin({ data: [{ user_id: "u-a", origem: "equipe", estrelas: 4 }, { user_id: null, origem: "celular", estrelas: null }], error: null });
    const c = await (await atendentes(url("atendentes"))).json();
    expect(c.data).toEqual([
      { user_id: "u-a", origem: "equipe", estrelas: 4, nome: "Ana" },
      { user_id: null, origem: "celular", estrelas: null, nome: null },
    ]);
  });
  it("atendentes traz nome", async () => {
    autorizar(); admin({ data: [{ user_id: "u-a", concluidos: 2 }, { user_id: "u-b", concluidos: 1 }], error: null });
    const c = await (await atendentes(url("atendentes"))).json();
    expect(c.data).toEqual([
      { user_id: "u-a", concluidos: 2, nome: "Ana" },
      { user_id: "u-b", concluidos: 1, nome: null },
    ]);
  });
});
