import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ criarContato: vi.fn(), criarLead: vi.fn() }));
vi.mock("@/app/api/v1/contacts/_handler", () => ({ createContactHandler: h.criarContato }));
vi.mock("@/app/api/v1/leads/_handler", () => ({ createLeadHandler: h.criarLead }));
vi.mock("@/lib/agent-engine/agent/router-config", () => ({ loadActiveRouter: async () => null }));
vi.mock("@/lib/agent-engine/agent/agent-config", () => ({
  loadPublishedAgentConfig: async () => ({ agentId: "22222222-2222-4222-8222-222222222222" }),
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { activateCampaign, enfileirarCandidatos, type Candidate } from "../store";
import type { CampaignConfig } from "../schema";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONFIG = {
  agent_id: "22222222-2222-4222-8222-222222222222",
  channel_session_id: "33333333-3333-4333-8333-333333333333",
  pipeline_id: "44444444-4444-4444-8444-444444444444",
  stage_id: "55555555-5555-4555-8555-555555555555",
  qualified_stage_id: "66666666-6666-4666-8666-666666666666",
  instruction: "Instrução longa o bastante",
  qualification: "Qualificação longa o bastante",
  ofertas: ["site"],
  legal_basis_ref: "legítimo interesse",
  funnel_entry: "on_start",
} as unknown as CampaignConfig;
const CANDIDATO = {
  id: "cand-1",
  phone: "5511999990000",
  selected: true,
  contact_id: null,
  data: { key: "cnpj:12345678000190", name: "Padaria", phone: "5511999990000" },
} as unknown as Candidate;

function fakeDb(campanha: Record<string, unknown>) {
  const sqls: { sql: string; params: unknown[] }[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    sqls.push({ sql, params });
    if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked: true }] };
    if (sql.includes("from ai_agents a join ai_agent_versions"))
      return { rows: [{ tool_ids: ["crm_move_lead_stage"], pipeline_ids: [CONFIG.pipeline_id] }] };
    if (sql.includes("select provider,status from channel_sessions")) return { rows: [{ provider: "waha", status: "WORKING" }] };
    if (sql.includes("from crm_stages")) return { rows: [{ id: "a" }, { id: "b" }] };
    if (sql.startsWith("select * from prospecting_campaigns")) return { rows: [campanha] };
    if (sql.startsWith("select * from prospecting_candidates")) return { rows: [CANDIDATO] };
    return { rows: [] };
  });
  const client = { query, release: vi.fn() };
  return { client, pool: { connect: async () => client } as never, sqls };
}

beforeEach(() => {
  h.criarContato.mockReset();
  h.criarLead.mockReset();
});

describe("campanha da Receita entra no CRM só no envio (on_send)", () => {
  it("enfileirarCandidatos com config on_start NÃO cria a pegada para a Receita", async () => {
    const { client, sqls } = fakeDb({});
    await enfileirarCandidatos(client as never, {} as never, ORG, { id: "c-1", name: "B", search: { origem: "receita" } } as never, CONFIG, [CANDIDATO]);
    expect(h.criarContato).not.toHaveBeenCalled();
    expect(sqls.some((q) => q.sql.includes("set status='queued'"))).toBe(true);
  });

  it("iniciar uma campanha da Receita com on_start grava on_send", async () => {
    const { pool, sqls } = fakeDb({
      id: "c-1",
      organization_id: ORG,
      name: "B",
      status: "draft",
      search_status: "succeeded",
      search: { origem: "receita" },
      config: { funnel_entry: "on_send" },
    });
    await activateCampaign(pool, {} as never, ORG, "c-1", CONFIG);
    const gravadas = sqls.filter((q) => q.sql.startsWith("update prospecting_campaigns set config=$3"));
    expect(gravadas.length).toBeGreaterThan(0);
    for (const g of gravadas) expect((g.params[2] as CampaignConfig).funnel_entry).toBe("on_send");
    expect(h.criarContato).not.toHaveBeenCalled();
  });
});

describe("iniciar campanha: recusa nomeia a que bloqueia e o primeiro início funciona", () => {
  const RASCUNHO = {
    id: "c-1",
    organization_id: ORG,
    name: "Nova",
    status: "draft",
    search_status: "succeeded",
    search: { origem: "receita" },
    config: { funnel_entry: "on_send" },
  };
  function comRodando(rodando: Record<string, unknown>) {
    const f = fakeDb(RASCUNHO);
    const base = f.client.query.getMockImplementation()!;
    f.client.query.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("status='running'") && sql.startsWith("select")) {
        f.sqls.push({ sql, params });
        return { rows: [rodando] };
      }
      return base(sql, params);
    });
    return f;
  }

  it("bloqueada por campanha da Receita: nomeia e diz o tipo", async () => {
    const { pool } = comRodando({ name: "Padarias SP", search: { origem: "receita" } });
    await expect(activateCampaign(pool, {} as never, ORG, "c-1", CONFIG)).rejects.toThrow(
      'Pause a campanha "Padarias SP" (Prospecção CNPJ Receita) antes de iniciar outra.',
    );
  });

  it("bloqueada por campanha de Prospecção comum: nomeia e diz o tipo", async () => {
    const { pool } = comRodando({ name: "Clínicas", search: { query: "clinica" } });
    await expect(activateCampaign(pool, {} as never, ORG, "c-1", CONFIG)).rejects.toThrow(
      'Pause a campanha "Clínicas" (Prospecção) antes de iniciar outra.',
    );
  });

  it("primeiro início de campanha da Receita recém-criada (config stub) com config on_send válida", async () => {
    const { pool, sqls } = fakeDb(RASCUNHO);
    const r = await activateCampaign(pool, {} as never, ORG, "c-1", {
      ...CONFIG,
      funnel_entry: "on_send",
    } as CampaignConfig);
    expect(r).toEqual({ started: true });
    expect(sqls.some((q) => q.sql.includes("status='running',next_send_at"))).toBe(true);
  });
});
