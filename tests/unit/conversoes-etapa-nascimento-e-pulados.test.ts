import { beforeEach, describe, expect, it, vi } from "vitest";


import { conversaoDeEtapaMetaHandler } from "@/lib/conversoes/etapa-meta.handler";


import type { EventRow } from "@/lib/event-log/dispatcher";

import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const ORG = "11111111-1111-1111-1111-111111111111";
const LEAD = "22222222-2222-2222-2222-222222222222";
const CONTATO = "33333333-3333-3333-3333-333333333333";
const ORCAMENTO = "44444444-4444-4444-8444-444444444444";
const CHAVE = `MetaEtapa:${ORCAMENTO}`;

let tabelas: Record<string, unknown>;
const upserts: Record<string, unknown>[] = [];

/** Banco de mentira com o livro-razão de verdade: o que foi gravado é relido. */
function fakeAdmin() {
  return {
    from(tabela: string) {
      const construtor = {
        select: () => construtor,
        eq: () => construtor,
        neq: () => construtor,
        in: () => construtor,
        order: () => construtor,
        limit: () => construtor,
        maybeSingle: async () => ({ data: tabelas[tabela] ?? null, error: null }),
        upsert: async (valores: Record<string, unknown>) => {
          if (tabela === "ad_conversion_dispatches") {
            upserts.push(valores);
            const antes = tabelas.ad_conversion_dispatches as Record<string, unknown> | null;
            tabelas.ad_conversion_dispatches = { ...(antes ?? {}), ...valores };
          }
          return { error: null };
        },
      };
      return construtor;
    },
    rpc: async () => ({ data: "token-decifrado", error: null }),
  };
}

const daPaginaComUtmMeta = {
  phone_number: "5511988887777",
  source_metadata: { ad_platform: "site", ad_source_id: null, utm_source: "instagram" },
};
const doCliqueParaWhatsApp = {
  phone_number: "5511988887777",
  source_metadata: { ad_platform: "meta_ads", ad_source_id: "ctwa-abc" },
};
const doGoogle = {
  phone_number: "5511988887777",
  source_metadata: {
    ad_platform: "google_ads",
    ad_source_id: "gclid-1",
    ad_raw: { click_identifiers: { gclid: "gclid-1" } },
  },
};

const regra = (extra: Record<string, unknown> = {}) => ({
  id: "r1",
  stage_id: ORCAMENTO,
  event_name: CHAVE,
  meta_event: "InitiateCheckout",
  enabled: true,
  configured_at: "2026-01-01T00:00:00Z",
  ...extra,
});

function base(contato: unknown) {
  tabelas = {
    meta_ads_conversion_rules: regra(),
    ad_conversion_dispatches: null,
    crm_stages: { id: ORCAMENTO },
    crm_leads: {
      id: LEAD,
      status: "open",
      value_cents: 900_00,
      currency: "BRL",
      closed_at: null,
      contact_id: CONTATO,
    },
    contacts: contato,
    ad_platform_connections: {
      dataset_id: "123456789012345",
      access_token_encrypted: "\\xdeadbeef",
      test_event_code: null,
      enabled: true,
    },
  };
  vi.mocked(createAdminClient).mockReturnValue(fakeAdmin() as never);
}

function mudouDeEtapa(extra: Partial<EventRow> = {}): EventRow {
  return {
    id: "evt",
    organization_id: ORG,
    event_type: "lead.stage_changed",
    entity_kind: "crm_lead",
    entity_id: LEAD,
    payload: { to_stage_id: ORCAMENTO },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: new Date().toISOString(),
    ...extra,
  };
}

const reenvio = (): EventRow =>
  mudouDeEtapa({ event_type: "ad_conversion.retry_requested", payload: { event_name: CHAVE } });

interface EventoEnviado {
  event_name: string;
  event_id: string;
  action_source: string;
  user_data: { ctwa_clid?: string; ph?: string[] };
  custom_data?: unknown;
}

function enviados(spy: ReturnType<typeof vi.spyOn>): EventoEnviado[] {
  return (spy.mock.calls as unknown[][]).map(
    (c) => (JSON.parse(String((c[1] as RequestInit).body)) as { data: EventoEnviado[] }).data[0]!,
  );
}

const aceito = () =>
  vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));

beforeEach(() => {
  upserts.length = 0;
  vi.restoreAllMocks();
});

const semClique = { phone_number: "5511988887777", source_metadata: {} };

function nasceu(extra: Partial<EventRow> = {}): EventRow {
  return mudouDeEtapa({
    event_type: "lead.created",
    payload: { pipeline_id: "p", stage_id: ORCAMENTO },
    ...extra,
  });
}

describe("o negócio que NASCE numa etapa com regra", () => {
  it("manda o evento da etapa, com o created_at do evento como momento", async () => {
    base(daPaginaComUtmMeta);
    const spy = aceito();
    const quando = new Date().toISOString();

    const r = await conversaoDeEtapaMetaHandler.handle(nasceu({ created_at: quando }));

    expect(r).toMatchObject({ consumer_key: "conversoes.etapa_meta", status: "ok" });
    expect(enviados(spy)[0]?.event_name).toBe("InitiateCheckout");
    expect(tabelas.ad_conversion_dispatches).toMatchObject({
      status: "sent",
      event_occurred_at: quando,
    });
  });

  it("sem stage_id no payload, lê a etapa do lead", async () => {
    base(daPaginaComUtmMeta);
    (tabelas.crm_leads as Record<string, unknown>).stage_id = ORCAMENTO;
    const spy = aceito();

    const r = await conversaoDeEtapaMetaHandler.handle(nasceu({ payload: {} }));

    expect(r.status).toBe("ok");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("nasceu na etapa e DEPOIS foi movido para ela: um envio só", async () => {
    base(daPaginaComUtmMeta);
    const spy = aceito();

    await conversaoDeEtapaMetaHandler.handle(nasceu());
    const r = await conversaoDeEtapaMetaHandler.handle(mudouDeEtapa());

    expect(r.detail).toBe("ja_enviada");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("etapa sem regra, ganho ou perda: nada, e sem linha", async () => {
    base(daPaginaComUtmMeta);
    const spy = vi.spyOn(globalThis, "fetch");
    tabelas.meta_ads_conversion_rules = null;
    expect((await conversaoDeEtapaMetaHandler.handle(nasceu())).detail).toBe(
      "etapa_sem_regra_meta",
    );
    tabelas.meta_ads_conversion_rules = regra();
    tabelas.crm_stages = null;
    expect((await conversaoDeEtapaMetaHandler.handle(nasceu())).detail).toBe("etapa_invalida");
    expect(spy).not.toHaveBeenCalled();
    expect(upserts).toHaveLength(0);
  });

  it("lead do Google nascido em etapa com regra Meta não vai para a Meta", async () => {
    base(doGoogle);
    const spy = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeEtapaMetaHandler.handle(nasceu());

    expect(r.detail).toBe("etapa_sem_origem_meta");
    expect(spy).not.toHaveBeenCalled();
    expect(upserts).toHaveLength(0);
  });

  it("nascimento anterior à regra não envia (e fica registrado como pulado)", async () => {
    base(daPaginaComUtmMeta);
    tabelas.meta_ads_conversion_rules = regra({ configured_at: new Date().toISOString() });
    const spy = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeEtapaMetaHandler.handle(
      nasceu({ created_at: "2026-01-02T00:00:00Z" }),
    );

    expect(r.detail).toBe("anterior_a_configuracao");
    expect(spy).not.toHaveBeenCalled();
    expect(tabelas.ad_conversion_dispatches).toMatchObject({
      status: "skipped",
      reason: "anterior_a_configuracao",
      platform: "meta_ads",
      event_name: CHAVE,
    });
  });
});

describe("o pulado por motivo do lead fica no livro-razão", () => {
  it("sem atribuição grava skipped/sem_atribuicao", async () => {
    base(semClique);
    const spy = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeEtapaMetaHandler.handle(mudouDeEtapa());

    expect(r.detail).toBe("sem_atribuicao");
    expect(spy).not.toHaveBeenCalled();
    expect(tabelas.ad_conversion_dispatches).toMatchObject({
      status: "skipped",
      reason: "sem_atribuicao",
      platform: "meta_ads",
      event_name: CHAVE,
    });
    // Sem o retrato: uma entrada futura com clique manda com o momento NOVO.
    const linha = tabelas.ad_conversion_dispatches as Record<string, unknown>;
    expect(linha.event_occurred_at ?? null).toBeNull();
    expect(linha.meta_event_name ?? null).toBeNull();
  });

  it("pulado sem atribuição e, dias depois, entra de novo com clique: manda com o momento novo", async () => {
    base(semClique);
    await conversaoDeEtapaMetaHandler.handle(
      mudouDeEtapa({ created_at: "2026-12-01T10:00:00Z" }),
    );
    tabelas.contacts = doCliqueParaWhatsApp;
    const spy = aceito();
    const depois = new Date().toISOString();

    await conversaoDeEtapaMetaHandler.handle(mudouDeEtapa({ created_at: depois }));

    expect(spy).toHaveBeenCalledTimes(1);
    expect(tabelas.ad_conversion_dispatches).toMatchObject({
      status: "sent",
      event_occurred_at: depois,
    });
  });

  it("o pulado que depois ganha clique e muda de etapa vira sent, linha única", async () => {
    base(semClique);
    await conversaoDeEtapaMetaHandler.handle(mudouDeEtapa());
    tabelas.contacts = doCliqueParaWhatsApp;
    const spy = aceito();

    const r = await conversaoDeEtapaMetaHandler.handle(mudouDeEtapa());

    expect(r.status).toBe("ok");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(tabelas.ad_conversion_dispatches).toMatchObject({ status: "sent", reason: null });
    expect(new Set(upserts.map((u) => u.event_name))).toEqual(new Set([CHAVE]));
  });

  it("o reprocessamento de um pulado sem novidade não envia", async () => {
    base(semClique);
    await conversaoDeEtapaMetaHandler.handle(mudouDeEtapa());
    const spy = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeEtapaMetaHandler.handle(
      mudouDeEtapa({ event_type: "ad_conversion.retry_requested", payload: { event_name: CHAVE } }),
    );

    // O pulado não guarda o retrato: o reenvio não tem o que mandar.
    expect(r.detail).toBe("sem_etapa_registrada");
    expect(spy).not.toHaveBeenCalled();
    expect(tabelas.ad_conversion_dispatches).toMatchObject({ status: "skipped" });
  });

  it("anterior à regra, depois entra de novo já com a regra: envia com o momento novo", async () => {
    base(daPaginaComUtmMeta);
    tabelas.meta_ads_conversion_rules = regra({ configured_at: "2026-06-01T00:00:00Z" });
    await conversaoDeEtapaMetaHandler.handle(mudouDeEtapa({ created_at: "2026-02-01T00:00:00Z" }));
    const spy = aceito();
    const agora = new Date().toISOString();

    const r = await conversaoDeEtapaMetaHandler.handle(mudouDeEtapa({ created_at: agora }));

    expect(r.status).toBe("ok");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(tabelas.ad_conversion_dispatches).toMatchObject({
      status: "sent",
      event_occurred_at: agora,
    });
  });

  it("um sent nunca vira skipped", async () => {
    base(daPaginaComUtmMeta);
    aceito();
    await conversaoDeEtapaMetaHandler.handle(mudouDeEtapa());
    tabelas.contacts = semClique;
    tabelas.meta_ads_conversion_rules = regra({ configured_at: new Date(Date.now() + 60_000).toISOString() });

    await conversaoDeEtapaMetaHandler.handle(mudouDeEtapa());
    await conversaoDeEtapaMetaHandler.handle(nasceu());

    expect(tabelas.ad_conversion_dispatches).toMatchObject({ status: "sent" });
  });
});

const provaDeNascimento = {
  meta_capi_lead_birth_v1: {
    platform: "meta_ads",
    source_type: "ad",
    ctwa_clid: "ctwa-abc",
    message_id: "55555555-5555-4555-8555-555555555555",
    conversation_id: "66666666-6666-4666-8666-666666666666",
    captured_at: "2026-12-01T00:00:00Z",
  },
};

describe("LeadSubmitted na etapa de nascimento não duplica o envio de lead novo", () => {
  it("com o envio de lead novo ligado, o nascimento não manda LeadSubmitted pela etapa", async () => {
    base(daPaginaComUtmMeta);
    (tabelas.crm_leads as Record<string, unknown>).source_metadata = provaDeNascimento;
    tabelas.meta_ads_conversion_rules = regra({ meta_event: "LeadSubmitted" });
    tabelas.organizations = { meta_lead_birth_enabled_at: "2026-01-01T00:00:00Z" };
    const spy = aceito();

    const r = await conversaoDeEtapaMetaHandler.handle(nasceu());

    expect(r).toMatchObject({ status: "skipped" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("com o envio de lead novo desligado, a etapa manda o LeadSubmitted", async () => {
    base(daPaginaComUtmMeta);
    tabelas.meta_ads_conversion_rules = regra({ meta_event: "LeadSubmitted" });
    tabelas.organizations = { meta_lead_birth_enabled_at: null };
    const spy = aceito();

    await conversaoDeEtapaMetaHandler.handle(nasceu());

    expect(enviados(spy)[0]?.event_name).toBe("LeadSubmitted");
  });

  it("entrar depois na etapa (não nascer) segue mandando, mesmo com lead novo ligado", async () => {
    base(daPaginaComUtmMeta);
    tabelas.meta_ads_conversion_rules = regra({ meta_event: "LeadSubmitted" });
    tabelas.organizations = { meta_lead_birth_enabled_at: "2026-01-01T00:00:00Z" };
    const spy = aceito();

    await conversaoDeEtapaMetaHandler.handle(mudouDeEtapa());

    expect(enviados(spy)[0]?.event_name).toBe("LeadSubmitted");
  });

  it("lead sem prova de nascimento pela conversa (formulário/API) segue pela etapa", async () => {
    base(daPaginaComUtmMeta);
    tabelas.meta_ads_conversion_rules = regra({ meta_event: "LeadSubmitted" });
    tabelas.organizations = { meta_lead_birth_enabled_at: "2026-01-01T00:00:00Z" };
    const spy = aceito();

    await conversaoDeEtapaMetaHandler.handle(nasceu());

    expect(enviados(spy)[0]?.event_name).toBe("LeadSubmitted");
  });
});

describe("o nascimento que nunca saiu, pedido pelo Reenviar não enviados", () => {
  it("vai como o lead.created original: etapa e MOMENTO do nascimento, event_id de sempre", async () => {
    base(daPaginaComUtmMeta);
    const spy = aceito();
    const nascimento = new Date(Date.now() - 5 * 86_400_000).toISOString();

    const r = await conversaoDeEtapaMetaHandler.handle(
      mudouDeEtapa({
        event_type: "ad_conversion.birth_backfill_requested",
        payload: { stage_id: ORCAMENTO, occurred_at: nascimento },
      }),
    );

    expect(r).toMatchObject({ consumer_key: "conversoes.etapa_meta", status: "ok" });
    expect(enviados(spy)[0]).toMatchObject({ event_name: "InitiateCheckout", event_id: `${LEAD}:${CHAVE}` });
    expect(tabelas.ad_conversion_dispatches).toMatchObject({ status: "sent", event_occurred_at: nascimento });
  });

  it("já enviado não sai de novo", async () => {
    base(daPaginaComUtmMeta);
    tabelas.ad_conversion_dispatches = { status: "sent" };
    const spy = aceito();
    const r = await conversaoDeEtapaMetaHandler.handle(
      mudouDeEtapa({
        event_type: "ad_conversion.birth_backfill_requested",
        payload: { stage_id: ORCAMENTO, occurred_at: new Date().toISOString() },
      }),
    );
    expect(r).toMatchObject({ status: "skipped", detail: "ja_enviada" });
    expect(spy).not.toHaveBeenCalled();
  });
});

