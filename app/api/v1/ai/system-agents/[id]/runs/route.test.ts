import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { createAdminClient } from "@/lib/supabase/admin";

import { AGENT_ID, ORG_ID, makeAdmin, mockPapel, type Op } from "../../test-helpers";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const ctx = { params: Promise.resolve({ id: AGENT_ID }) };
const URL_ = `http://localhost/api/v1/ai/system-agents/${AGENT_ID}/runs`;

const RUN = {
  id: "r1",
  system_agent_id: AGENT_ID,
  contact_id: null,
  lead_id: null,
  conversation_id: null,
  outcome: "agiu",
  actions: [{ tool: "crm_move_lead_stage", alvo: "l1", resumo: "moveu" }],
  reason: "pagou",
  input_tokens: 10,
  output_tokens: 5,
  cost_usd_micros: 1200,
  created_at: "2026-12-17T10:00:00Z",
};

function admin(hojeContadas: number, limite: number) {
  return makeAdmin((op: Op) => {
    if (op.table === "system_agents") return { data: { id: AGENT_ID, daily_run_limit: limite } };
    if (op.table === "organizations") return { data: { timezone: "America/Sao_Paulo" } };
    if (op.table === "system_agent_runs") {
      const temNot = op.filters.some((f) => f[0] === "not");
      const temOutcome = op.filters.some((f) => f[0] === "eq" && f[1] === "outcome");
      const gte = op.filters.find((f) => f[0] === "gte")?.[2] as string | undefined;
      const seteDias = gte !== undefined && Date.now() - Date.parse(gte) > 2 * 86_400_000;
      if (temNot && !seteDias && !temOutcome) return { count: hojeContadas };
      if (temNot && seteDias) return { data: [{ outcome: "agiu", cost_usd_micros: 1200 }, { outcome: "nada_a_fazer", cost_usd_micros: 300 }] };
      return { data: [RUN] };
    }
    return {};
  });
}

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/ai/system-agents/:id/runs", () => {
  it("devolve execuções sem texto de mensagem e o resumo de 7 dias", async () => {
    mockPapel("manager");
    const a = admin(3, 500);
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { GET } = await import("./route");
    const res = await GET(new NextRequest(URL_), ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { runs: Array<Record<string, unknown>>; resumo: Record<string, unknown> } };
    for (const r of body.data.runs) {
      for (const k of Object.keys(r)) expect(k).not.toMatch(/body|text|content|message|transcri/i);
    }
    expect(body.data.resumo).toEqual({ execucoes: 2, agiu: 1, custo_usd_micros: 1500, limite_atingido_hoje: false });
    for (const o of a.ops) expect(o.filters).toContainEqual(["eq", o.table === "organizations" ? "id" : "organization_id", ORG_ID]);
  });

  it("limite_atingido_hoje quando as execuções de hoje alcançam o limite", async () => {
    mockPapel("manager");
    vi.mocked(createAdminClient).mockReturnValue(admin(500, 500).client as never);
    const { GET } = await import("./route");
    const body = (await (await GET(new NextRequest(URL_), ctx)).json()) as { data: { resumo: { limite_atingido_hoje: boolean } } };
    expect(body.data.resumo.limite_atingido_hoje).toBe(true);
  });

  it("agent → 403", async () => {
    mockPapel("agent");
    vi.mocked(createAdminClient).mockReturnValue(admin(0, 500).client as never);
    const { GET } = await import("./route");
    expect((await GET(new NextRequest(URL_), ctx)).status).toBe(403);
  });
});
