import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

import { AGENT_ID, ORG_ID, makeAdmin, mockPapel, type Op } from "../test-helpers";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ctx = { params: Promise.resolve({ id: AGENT_ID }) };
const URL_ = `http://localhost/api/v1/ai/system-agents/${AGENT_ID}`;

const LINHA = {
  id: AGENT_ID,
  name: "Organizador",
  enabled: false,
  instructions: "x",
  credential_id: null,
  model: null,
  pipeline_ids: [],
  permissions: {},
  read_media: true,
  daily_run_limit: 500,
};

function admin(existe = true) {
  return makeAdmin((op: Op) => {
    if (op.table !== "system_agents") return {};
    if (op.op === "update") return { data: { ...LINHA, ...(op.payload as object) } };
    if (op.op === "delete") return { data: existe ? { id: AGENT_ID } : null };
    return { data: existe ? LINHA : null };
  });
}

beforeEach(() => vi.clearAllMocks());

describe("/api/v1/ai/system-agents/:id", () => {
  it("PATCH daily_run_limit=800 é persistido e auditado", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const res = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ daily_run_limit: 800 }) }), ctx);
    expect(res.status).toBe(200);
    const up = a.ops.find((o) => o.op === "update");
    expect(up?.payload).toEqual({ daily_run_limit: 800 });
    expect(up?.filters).toContainEqual(["eq", "organization_id", ORG_ID]);
    const body = (await res.json()) as { data: { agent: { daily_run_limit: number } } };
    expect(body.data.agent.daily_run_limit).toBe(800);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "system_agent.updated" }));
  });

  it("PATCH grava media_settings, evaluate_after_minutes e permissions.avaliar", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const ms = { foto: { ativo: true, origem: "lead", instrucao: "Leia o comprovante", exemplo_path: null } };
    const res = await PATCH(
      new NextRequest(URL_, {
        method: "PATCH",
        body: JSON.stringify({ media_settings: ms, evaluate_after_minutes: 30, permissions: { avaliar: true } }),
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    const up = a.ops.find((o) => o.op === "update");
    const payload = up?.payload as { media_settings: unknown; evaluate_after_minutes: number; permissions: { avaliar: boolean } };
    expect(payload.media_settings).toEqual(ms);
    expect(payload.evaluate_after_minutes).toBe(30);
    expect(payload.permissions.avaliar).toBe(true);
  });

  it.each([29, 10081])("PATCH evaluate_after_minutes=%i → 422", async (n) => {
    mockPapel("admin");
    vi.mocked(createAdminClient).mockReturnValue(admin().client as never);
    const { PATCH } = await import("./route");
    const res = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ evaluate_after_minutes: n }) }), ctx);
    expect(res.status).toBe(422);
  });

  it("PATCH com origem inválida ou instrução > 2000 → 422", async () => {
    mockPapel("admin");
    vi.mocked(createAdminClient).mockReturnValue(admin().client as never);
    const { PATCH } = await import("./route");
    for (const foto of [
      { ativo: true, origem: "todos" },
      { ativo: true, instrucao: "x".repeat(2001) },
    ]) {
      const res = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ media_settings: { foto } }) }), ctx);
      expect(res.status).toBe(422);
    }
  });

  it("PATCH nunca muda exemplo_path: ignora o do cliente e preserva o gravado; tipo ausente fica como está", async () => {
    mockPapel("admin");
    const foto = `${ORG_ID}/system-agents/${AGENT_ID}/foto-exemplo.png`;
    const doc = `${ORG_ID}/system-agents/${AGENT_ID}/documento-exemplo.pdf`;
    const gravado = {
      foto: { ativo: true, origem: "lead", instrucao: "a", exemplo_path: foto },
      documento: { ativo: true, origem: "ambos", instrucao: "b", exemplo_path: doc },
    };
    const a = makeAdmin((op: Op) => {
      if (op.table !== "system_agents") return {};
      if (op.op === "update") return { data: { ...LINHA, ...(op.payload as object) } };
      return { data: { ...LINHA, media_settings: gravado } };
    });
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    // só foto, sem exemplo_path; e um exemplo_path forjado de outra org
    const res = await PATCH(
      new NextRequest(URL_, {
        method: "PATCH",
        body: JSON.stringify({ media_settings: { foto: { ativo: false, origem: "equipe", instrucao: "novo", exemplo_path: "outra-org/x.png" } } }),
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    const up = a.ops.find((o) => o.op === "update")?.payload as { media_settings: typeof gravado };
    expect(up.media_settings.foto).toEqual({ ativo: false, origem: "equipe", instrucao: "novo", exemplo_path: foto });
    expect(up.media_settings.documento).toEqual(gravado.documento);

    const res2 = await PATCH(
      new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ media_settings: { foto: { ativo: true } } }) }),
      ctx,
    );
    expect(res2.status).toBe(200);
    const up2 = a.ops.filter((o) => o.op === "update")[1]?.payload as { media_settings: typeof gravado };
    expect(up2.media_settings.foto.exemplo_path).toBe(foto);
    expect(up2.media_settings.documento.exemplo_path).toBe(doc);
  });

  it("GET num banco sem a 9133 recua para as colunas antigas", async () => {
    mockPapel("manager");
    const tentativas: string[] = [];
    const a = makeAdmin(() => ({ data: LINHA }));
    const from = a.client.from.bind(a.client);
    a.client.from = ((t: string) => {
      const b = from(t) as Record<string, unknown>;
      const select = b.select as (c: string) => unknown;
      b.select = (c: string) => {
        tentativas.push(c);
        if (c.includes("media_settings")) {
          const e = { code: "42703", message: "column system_agents.media_settings does not exist" };
          const falha = { maybeSingle: async () => ({ data: null, error: e }), eq: () => falha };
          return falha;
        }
        return select(c);
      };
      return b;
    }) as never;
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { GET } = await import("./route");
    const res = await GET(new NextRequest(URL_), ctx);
    expect(res.status).toBe(200);
    expect(tentativas).toHaveLength(2);
    expect(tentativas[1]).not.toContain("media_settings");
  });

  it("GET com erro que não é coluna inexistente → 500 sem segunda tentativa", async () => {
    mockPapel("manager");
    let n = 0;
    const a = makeAdmin(() => ({ data: LINHA }));
    const from = a.client.from.bind(a.client);
    a.client.from = ((t: string) => {
      const b = from(t) as Record<string, unknown>;
      b.select = () => {
        n++;
        const falha = { maybeSingle: async () => ({ data: null, error: { code: "57014", message: "timeout media_settings" } }), eq: () => falha };
        return falha;
      };
      return b;
    }) as never;
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { GET } = await import("./route");
    expect((await GET(new NextRequest(URL_), ctx)).status).toBe(500);
    expect(n).toBe(1);
  });

  it("PATCH fora da faixa → 422", async () => {
    mockPapel("admin");
    vi.mocked(createAdminClient).mockReturnValue(admin().client as never);
    const { PATCH } = await import("./route");
    const res = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ daily_run_limit: 0 }) }), ctx);
    expect(res.status).toBe(422);
  });

  it("GET de outra org → 404", async () => {
    mockPapel("manager");
    vi.mocked(createAdminClient).mockReturnValue(admin(false).client as never);
    const { GET } = await import("./route");
    expect((await GET(new NextRequest(URL_), ctx)).status).toBe(404);
  });

  it("DELETE audita system_agent.deleted", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { DELETE } = await import("./route");
    const res = await DELETE(new NextRequest(URL_, { method: "DELETE" }), ctx);
    expect(res.status).toBe(200);
    expect(a.ops.find((o) => o.op === "delete")?.filters).toContainEqual(["eq", "organization_id", ORG_ID]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "system_agent.deleted" }));
  });

  it("DELETE por agent → 403", async () => {
    mockPapel("agent");
    vi.mocked(createAdminClient).mockReturnValue(admin().client as never);
    const { DELETE } = await import("./route");
    expect((await DELETE(new NextRequest(URL_, { method: "DELETE" }), ctx)).status).toBe(403);
  });
});

describe("banco sem a migration 9133", () => {
  it("PATCH media_settings → 409 'Atualize o banco: rode a migration 9133'", async () => {
    mockPapel("admin");
    const a = makeAdmin((op: Op) => {
      if (op.table !== "system_agents") return {};
      return { error: { code: "42703", message: "column system_agents.media_settings does not exist" } };
    });
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const ms = { foto: { ativo: true, origem: "lead", instrucao: "", exemplo_path: null } };
    const res = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ media_settings: ms }) }), ctx);
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("Atualize o banco: rode a migration 9133");
  });

  it("PATCH evaluate_after_minutes com update recusado (PGRST204) → 409", async () => {
    mockPapel("admin");
    const a = makeAdmin((op: Op) => {
      if (op.table !== "system_agents") return {};
      if (op.op === "update") return { error: { code: "PGRST204", message: "Could not find the 'evaluate_after_minutes' column" } };
      return { data: LINHA };
    });
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const res = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ evaluate_after_minutes: 60 }) }), ctx);
    expect(res.status).toBe(409);
  });
});

