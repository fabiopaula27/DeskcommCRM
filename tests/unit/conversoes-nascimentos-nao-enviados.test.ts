import { describe, expect, it, vi } from "vitest";

import { comoNascimento } from "@/lib/conversoes/etapa-do-evento";
import {
  listarNascimentosNaoEnviados,
  negociosDosNascimentos,
} from "@/lib/conversoes/nascimentos-nao-enviados";

vi.mock("@/lib/relatorios/contatos-do-periodo", () => ({
  lerContatosDoPeriodo: vi.fn(async () => [
    { id: "c1", name: null, created_at: "2026-12-24T10:00:00Z", ad_platform: "meta_ads" },
    { id: "c2", name: null, created_at: "2026-12-24T10:00:00Z", ad_platform: null },
  ]),
}));

const ETAPA = "22222222-2222-4222-8222-222222222222";
const OUTRA = "33333333-3333-4333-8333-333333333333";

type Linha = Record<string, unknown>;
function fake(tabelas: Record<string, Linha[]>) {
  const filtrosVistos: { tabela: string; col: string; val: unknown }[] = [];
  return {
    filtrosVistos,
    from(tabela: string) {
      let linhas = [...(tabelas[tabela] ?? [])];
      const q = {
        select: () => q,
        eq: (col: string, val: unknown) => {
          filtrosVistos.push({ tabela, col, val });
          linhas = linhas.filter((l) => l[col] === undefined || l[col] === val);
          return q;
        },
        in: (col: string, vals: unknown[]) => {
          linhas = linhas.filter((l) => vals.includes(l[col]));
          return q;
        },
        order: () => q,
        range: async () => ({ data: linhas, error: null }),
        then: (r: (v: unknown) => unknown) => r({ data: linhas, error: null }),
      };
      return q;
    },
  };
}

const regraMeta = (stage: string, configured = "2026-12-01T00:00:00Z") => ({
  id: "r",
  stage_id: stage,
  event_name: `MetaEtapa:${stage}`,
  meta_event: "InitiateCheckout",
  enabled: true,
  configured_at: configured,
});

describe("nascimentos que nunca saíram", () => {
  it("nascimento fora do prazo da plataforma não entra na lista, e é contado à parte", async () => {
    const admin = fake({
      meta_ads_conversion_rules: [regraMeta(ETAPA)],
      google_ads_conversion_rules: [],
      crm_leads: [{ id: "l1", contact_id: "c1" }, { id: "l2", contact_id: "c1" }],
      event_log: [
        { entity_id: "l1", event_type: "lead.created", status: "done", payload: { stage_id: ETAPA }, created_at: "2026-12-10T10:00:00Z" },
        { entity_id: "l2", event_type: "lead.created", status: "done", payload: { stage_id: ETAPA }, created_at: "2026-12-27T10:00:00Z" },
      ],
      ad_conversion_dispatches: [],
    });
    const foraDoPrazo: string[] = [];
    const r = await listarNascimentosNaoEnviados(
      admin as never,
      "org",
      { from: new Date(0), to: new Date("2026-12-29T12:00:00Z") },
      {},
      { agora: new Date("2026-12-29T12:00:00Z"), aoFicarForaDoPrazo: (n) => foraDoPrazo.push(n.leadId) },
    );
    expect(r.map((n) => n.leadId)).toEqual(["l2"]);
    expect(foraDoPrazo).toEqual(["l1"]);
  });

  it("acha o negócio rastreado nascido na etapa com regra, sem linha no livro-razão", async () => {
    const admin = fake({
      meta_ads_conversion_rules: [regraMeta(ETAPA)],
      google_ads_conversion_rules: [],
      crm_leads: [
        { id: "l1", contact_id: "c1" },
        { id: "l2", contact_id: "c2" },
        { id: "l3", contact_id: "c1" },
        { id: "l4", contact_id: "c1" },
      ],
      event_log: [
        { entity_id: "l1", event_type: "lead.created", status: "done", payload: { stage_id: ETAPA }, created_at: "2026-12-24T10:00:00Z" },
        { entity_id: "l2", event_type: "lead.created", status: "done", payload: { stage_id: ETAPA }, created_at: "2026-12-24T10:00:00Z" },
        { entity_id: "l3", event_type: "lead.created", status: "done", payload: { stage_id: OUTRA }, created_at: "2026-12-24T10:00:00Z" },
        { entity_id: "l4", event_type: "lead.created", status: "done", payload: { stage_id: ETAPA }, created_at: "2026-12-24T10:00:00Z" },
      ],
      ad_conversion_dispatches: [{ lead_id: "l4", event_name: `MetaEtapa:${ETAPA}` }],
    });
    const r = await listarNascimentosNaoEnviados(admin as never, "org", { from: new Date(0), to: new Date() }, {}, { agora: new Date("2026-12-29T12:00:00Z") });
    // l2: contato sem anúncio; l3: nasceu em etapa sem regra; l4: já tem linha.
    expect(r).toEqual([
      { leadId: "l1", stageId: ETAPA, ocorridoEm: "2026-12-24T10:00:00Z", plataforma: "meta_ads", evento: `MetaEtapa:${ETAPA}` },
    ]);
    expect(admin.filtrosVistos.filter((f) => f.col === "organization_id").every((f) => f.val === "org")).toBe(true);
  });

  it("não repete quem já tem pedido em curso nem quem nasceu antes da regra", async () => {
    const admin = fake({
      meta_ads_conversion_rules: [regraMeta(ETAPA, "2026-12-25T00:00:00Z")],
      google_ads_conversion_rules: [],
      crm_leads: [{ id: "l1", contact_id: "c1" }],
      event_log: [
        { entity_id: "l1", event_type: "lead.created", status: "done", payload: { stage_id: ETAPA }, created_at: "2026-12-24T10:00:00Z" },
      ],
      ad_conversion_dispatches: [],
    });
    expect(await listarNascimentosNaoEnviados(admin as never, "org", { from: new Date(0), to: new Date() }, {}, { agora: new Date("2026-12-29T12:00:00Z") })).toEqual([]);

    const emCurso = fake({
      meta_ads_conversion_rules: [regraMeta(ETAPA)],
      google_ads_conversion_rules: [],
      crm_leads: [{ id: "l1", contact_id: "c1" }],
      event_log: [
        { entity_id: "l1", event_type: "lead.created", status: "done", payload: { stage_id: ETAPA }, created_at: "2026-12-24T10:00:00Z" },
        { entity_id: "l1", event_type: "ad_conversion.birth_backfill_requested", status: "pending", payload: {}, created_at: "2026-12-29T10:00:00Z" },
      ],
      ad_conversion_dispatches: [],
    });
    expect(await listarNascimentosNaoEnviados(emCurso as never, "org", { from: new Date(0), to: new Date() }, {}, { agora: new Date("2026-12-29T12:00:00Z") })).toEqual([]);
  });

  it("um pedido por negócio", () => {
    const n = { stageId: ETAPA, ocorridoEm: "x", evento: "e" };
    expect(
      negociosDosNascimentos([
        { ...n, leadId: "a", plataforma: "meta_ads" },
        { ...n, leadId: "a", plataforma: "google_ads" },
      ]),
    ).toHaveLength(1);
  });

  it("o pedido vira o lead.created original, com etapa e momento do nascimento", () => {
    const row = {
      id: "e",
      organization_id: "o",
      event_type: "ad_conversion.birth_backfill_requested",
      entity_kind: "crm_lead",
      entity_id: "l1",
      payload: { stage_id: ETAPA, occurred_at: "2026-12-24T10:00:00.000Z" },
      metadata: {},
      consumed_by: [],
      attempts: 0,
      created_at: "2026-12-29T10:00:00.000Z",
    };
    expect(comoNascimento(row)).toMatchObject({
      event_type: "lead.created",
      payload: { stage_id: ETAPA },
      created_at: "2026-12-24T10:00:00.000Z",
    });
    expect(comoNascimento({ ...row, payload: { stage_id: "x" } }).created_at).toBeUndefined();
    const outro = { ...row, event_type: "lead.created" };
    expect(comoNascimento(outro)).toBe(outro);
  });
});
