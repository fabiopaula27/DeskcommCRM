import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

import { AGENT_ID, ORG_ID, PIPE_ID, makeAdmin, mockPapel, type Op } from "./test-helpers";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

function post(body: unknown) {
  return new NextRequest("http://localhost/api/v1/ai/system-agents", { method: "POST", body: JSON.stringify(body) });
}

const VALIDO = { name: "Organizador", instructions: "Mova quando pagar", pipeline_ids: [PIPE_ID], permissions: {} };

function admin(pipelinesDaOrg: string[] = [PIPE_ID]) {
  return makeAdmin((op: Op) => {
    if (op.table === "crm_pipelines") {
      const pedidos = (op.filters.find((f) => f[0] === "in")?.[2] ?? []) as string[];
      return { data: pedidos.filter((p) => pipelinesDaOrg.includes(p)).map((id) => ({ id })) };
    }
    if (op.table === "system_agents" && op.op === "insert") return { data: { id: AGENT_ID } };
    if (op.table === "system_agents") return { data: [] };
    return {};
  });
}

beforeEach(() => vi.clearAllMocks());

describe("POST /api/v1/ai/system-agents", () => {
  it("sem nome → 422", async () => {
    mockPapel("admin");
    vi.mocked(createAdminClient).mockReturnValue(admin().client as never);
    const { POST } = await import("./route");
    const res = await POST(post({ ...VALIDO, name: "" }));
    expect(res.status).toBe(422);
  });

  it("funil de outra organização → 422 e nada inserido", async () => {
    mockPapel("admin");
    const a = admin([]);
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { POST } = await import("./route");
    const res = await POST(post(VALIDO));
    expect(res.status).toBe(422);
    expect(a.ops.some((o) => o.op === "insert")).toBe(false);
    expect(a.ops.find((o) => o.table === "crm_pipelines")?.filters).toContainEqual(["eq", "organization_id", ORG_ID]);
  });

  it("grava media_settings", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { POST } = await import("./route");
    const res = await POST(post({ ...VALIDO, media_settings: { documento: { ativo: true } } }));
    expect(res.status).toBe(201);
    const ins = a.ops.find((o) => o.op === "insert")?.payload as Record<string, unknown>;
    expect(ins.media_settings).toEqual({ documento: { ativo: true, origem: "equipe", instrucao: "", exemplo_path: null } });
  });

  it("exemplo_path na criação → 422 (o exemplo sobe depois)", async () => {
    mockPapel("admin");
    vi.mocked(createAdminClient).mockReturnValue(admin().client as never);
    const { POST } = await import("./route");
    const res = await POST(post({ ...VALIDO, media_settings: { foto: { ativo: true, exemplo_path: "a/b.png" } } }));
    expect(res.status).toBe(422);
  });

  it("papel agent → 403", async () => {
    mockPapel("agent");
    vi.mocked(createAdminClient).mockReturnValue(admin().client as never);
    const { POST } = await import("./route");
    const res = await POST(post(VALIDO));
    expect(res.status).toBe(403);
  });

  it("manager também não escreve → 403", async () => {
    mockPapel("manager");
    vi.mocked(createAdminClient).mockReturnValue(admin().client as never);
    const { POST } = await import("./route");
    expect((await POST(post(VALIDO))).status).toBe(403);
  });

  it("sucesso → 201, org da sessão, padrões aplicados e audit system_agent.created", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { POST } = await import("./route");
    const res = await POST(post({ ...VALIDO, organization_id: "99999999-9999-4999-8999-999999999999" }));
    expect(res.status).toBe(201);
    const ins = a.ops.find((o) => o.op === "insert")?.payload as Record<string, unknown>;
    expect(ins.organization_id).toBe(ORG_ID);
    expect(ins.daily_run_limit).toBe(500);
    expect(ins.read_media).toBe(true);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "system_agent.created", organizationId: ORG_ID, resourceId: AGENT_ID }),
    );
  });
});

describe("GET /api/v1/ai/system-agents", () => {
  it("manager lê, filtrando pela org", async () => {
    mockPapel("manager");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { GET } = await import("./route");
    const res = await GET(new NextRequest("http://localhost/api/v1/ai/system-agents"));
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Request-Id")).toBeTruthy();
    expect(a.ops[0]?.filters).toContainEqual(["eq", "organization_id", ORG_ID]);
  });

  it("agent não lê → 403", async () => {
    mockPapel("agent");
    vi.mocked(createAdminClient).mockReturnValue(admin().client as never);
    const { GET } = await import("./route");
    expect((await GET(new NextRequest("http://localhost/api/v1/ai/system-agents"))).status).toBe(403);
  });
});

describe("POST /api/v1/ai/system-agents — agente de atendimento (9135)", () => {
  it("agente padrão sem evaluation_settings não toca as colunas novas", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { POST } = await import("./route");
    const res = await POST(post(VALIDO));
    expect(res.status).toBe(201);
    const ins = a.ops.find((o) => o.op === "insert")?.payload as Record<string, unknown>;
    expect(ins).not.toHaveProperty("kind");
    expect(ins).not.toHaveProperty("evaluation_settings");
  });

  it("kind=atendimento grava kind e a configuração padrão completa", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { POST } = await import("./route");
    const res = await POST(post({ ...VALIDO, kind: "atendimento", evaluation_settings: { avaliar_apos_horas: 4 } }));
    expect(res.status).toBe(201);
    const ins = a.ops.find((o) => o.op === "insert")?.payload as {
      kind: string;
      evaluation_settings: { avaliar_apos_horas: number; perfis: string[] };
    };
    expect(ins.kind).toBe("atendimento");
    expect(ins.evaluation_settings.avaliar_apos_horas).toBe(4);
    expect(ins.evaluation_settings.perfis).toEqual(["atendimento", "comercial"]);
  });

  it("pesos que não somam 100 → 400 e nada inserido", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { POST } = await import("./route");
    const res = await POST(
      post({ ...VALIDO, kind: "atendimento", evaluation_settings: { pesos: { atendimento: { comunicacao: 10 } } } }),
    );
    expect(res.status).toBe(400);
    expect(a.ops.some((o) => o.op === "insert")).toBe(false);
  });

  it("kind desconhecido → 422", async () => {
    mockPapel("admin");
    vi.mocked(createAdminClient).mockReturnValue(admin().client as never);
    const { POST } = await import("./route");
    expect((await POST(post({ ...VALIDO, kind: "outro" }))).status).toBe(422);
  });

  it("banco sem a 9135 → 409 com a mensagem da migration", async () => {
    mockPapel("admin");
    const a = makeAdmin((op: Op) => {
      if (op.table === "crm_pipelines") return { data: [{ id: PIPE_ID }] };
      if (op.op === "insert") return { error: { code: "PGRST204", message: "Could not find the 'kind' column" } };
      return {};
    });
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { POST } = await import("./route");
    const res = await POST(post({ ...VALIDO, kind: "atendimento" }));
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("9135");
  });
});
