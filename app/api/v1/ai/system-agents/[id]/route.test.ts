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

  it("PATCH com exemplo_path de outra organização → 422 e nada gravado", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const ms = { foto: { ativo: true, exemplo_path: "99999999-9999-4999-8999-999999999999/system-agents/x/foto-exemplo.png" } };
    const res = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ media_settings: ms }) }), ctx);
    expect(res.status).toBe(422);
    expect(a.ops.some((o) => o.op === "update")).toBe(false);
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
