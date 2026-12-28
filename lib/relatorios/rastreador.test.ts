import { describe, expect, it } from "vitest";

import { diasDoPeriodo, resumirRastreador, rotuloDoEvento, rotuloDoMotivo } from "./rastreador";

const TZ = "America/Sao_Paulo";
const DIAS = ["2026-12-01", "2026-12-02"];

describe("resumirRastreador", () => {
  it("sem nada: tudo zero, taxa 0, um ponto por dia", () => {
    const r = resumirRastreador({ contatos: [], vendas: [], envios: [], cliques: [] }, DIAS, TZ);
    expect(r).toMatchObject({ leads: 0, com_rastreio: 0, sem_rastreio: 0, vendas: 0, taxa: 0 });
    expect(r.por_dia).toEqual([
      { dia: "2026-12-01", meta: 0, google: 0, sem: 0 },
      { dia: "2026-12-02", meta: 0, google: 0, sem: 0 },
    ]);
  });

  it("separa leads por origem, venda pela origem real e envios por status", () => {
    const r = resumirRastreador(
      {
        contatos: [
          { created_at: "2026-12-01T15:00:00Z", ad_platform: "meta_ads" },
          { created_at: "2026-12-01T15:00:00Z", ad_platform: "google_ads" },
          // 23:30 de 01/12 em SP: conta no dia 01, não no 02
          { created_at: "2026-12-02T02:30:00Z", ad_platform: null },
        ],
        vendas: [
          { value_cents: 1000, ad_platform: "google_ads" },
          { value_cents: null, ad_platform: "meta_ads" },
          { value_cents: 500, ad_platform: null },
        ],
        envios: [
          { platform: "meta_ads", status: "sent", reason: null, event_name: "Purchase" },
          { platform: "meta_ads", status: "sent", reason: null, event_name: "PurchaseOutraOrigem" },
          { platform: "google_ads", status: "skipped", reason: "sem_valor", event_name: "PurchaseSemCliqueGoogle" },
          { platform: "google_ads", status: "error", reason: "recusado_pela_plataforma", event_name: "Purchase" },
        ],
        cliques: [{ plataforma: "google_ads" }, { plataforma: "google_ads" }],
      },
      DIAS,
      TZ,
    );
    expect(r).toMatchObject({ leads: 3, com_rastreio: 2, sem_rastreio: 1, vendas: 3 });
    expect(r.taxa).toBeCloseTo(1);
    expect(r.plataformas.google_ads).toMatchObject({
      leads: 1, cliques: 2, vendas: 1, receita_cents: 1000, enviados: 0, pendentes: 0, pulados: 1, recusados: 1, extras: 1,
    });
    expect(r.plataformas.meta_ads).toMatchObject({ leads: 1, vendas: 1, receita_cents: 0, enviados: 2, extras: 1 });
    expect(r.plataformas.google_ads.motivos).toEqual([
      { motivo: "recusado_pela_plataforma", total: 1 },
      { motivo: "sem_valor", total: 1 },
    ]);
    expect(r.por_dia[0]).toEqual({ dia: "2026-12-01", meta: 1, google: 1, sem: 1 });
  });

  it("diasDoPeriodo lista os dias no fuso", () => {
    expect(diasDoPeriodo(new Date("2026-12-01T03:00:00Z"), new Date("2026-12-03T02:59:59Z"), TZ)).toEqual([
      "2026-12-01",
      "2026-12-02",
    ]);
  });
});

describe("rotuloDoEvento", () => {
  const ID = "11111111-1111-4111-8111-111111111111";
  const ctx = {
    etapas: new Map([[ID, "Orçamento"]]),
    regrasGoogle: new Map([["QualificadoX", "Qualificado (Google)"]]),
  };
  it.each([
    ["Lead", "Lead"],
    ["LeadSubmitted", "Lead enviado"],
    ["QualifiedLead", "Lead qualificado"],
    ["Purchase", "Purchase (venda)"],
    ["PurchaseOutraOrigem", "Venda de outra origem"],
  ])("Meta %s", (e, r) => expect(rotuloDoEvento("meta_ads", e, ctx)).toBe(r));
  it("Google sem clique", () =>
    expect(rotuloDoEvento("google_ads", "PurchaseSemCliqueGoogle", ctx)).toBe("Venda sem clique (telefone)"));
  it("etapa conhecida, desconhecida", () => {
    expect(rotuloDoEvento("meta_ads", `MetaEtapa:${ID}`, ctx)).toBe("Etapa: Orçamento");
    expect(rotuloDoEvento("meta_ads", "MetaEtapa:22222222-2222-4222-8222-222222222222", ctx)).toBe("Etapa removida");
  });
  it("Google com regra usa o label; sem regra, o nome cru", () => {
    expect(rotuloDoEvento("google_ads", "QualificadoX", ctx)).toBe("Qualificado (Google)");
    expect(rotuloDoEvento("google_ads", "Outro", ctx)).toBe("Outro");
  });
});

describe("tipos de conversão enviados", () => {
  it("conta só sent, ordena por total desc e rótulo, omite zero, separa plataformas", () => {
    const e = (platform: string, status: string, event_name: string) => ({ platform, status, reason: null, event_name });
    const r = resumirRastreador(
      {
        contatos: [],
        vendas: [],
        cliques: [],
        envios: [
          e("meta_ads", "sent", "Purchase"),
          e("meta_ads", "sent", "Lead"),
          e("meta_ads", "sent", "Lead"),
          e("meta_ads", "sent", "LeadSubmitted"),
          e("meta_ads", "error", "QualifiedLead"),
          e("meta_ads", "skipped", "Purchase"),
          e("google_ads", "sent", "Purchase"),
        ],
      },
      DIAS,
      TZ,
    );
    expect(r.tipos.meta_ads).toEqual([
      { evento: "Lead", rotulo: "Lead", total: 2 },
      { evento: "LeadSubmitted", rotulo: "Lead enviado", total: 1 },
      { evento: "Purchase", rotulo: "Purchase (venda)", total: 1 },
    ]);
    expect(r.tipos.google_ads).toEqual([{ evento: "Purchase", rotulo: "Purchase (venda)", total: 1 }]);
  });
  it("sem envios: listas vazias", () => {
    const r = resumirRastreador({ contatos: [], vendas: [], envios: [], cliques: [] }, DIAS, TZ);
    expect(r.tipos).toEqual({ meta_ads: [], google_ads: [] });
  });
});

describe("pulados", () => {
  it("skipped não é pendente: vira pulados, com o motivo e o rótulo em português", () => {
    const r = resumirRastreador(
      {
        contatos: [], vendas: [], cliques: [],
        envios: [
          { platform: "meta_ads", status: "skipped", reason: "sem_atribuicao", event_name: "MetaEtapa:1" },
          { platform: "meta_ads", status: "skipped", reason: "sem_atribuicao", event_name: "MetaEtapa:2" },
          { platform: "meta_ads", status: "skipped", reason: "anterior_a_configuracao", event_name: "MetaEtapa:1" },
          { platform: "meta_ads", status: "pending", reason: null, event_name: "Purchase" },
        ],
      },
      DIAS,
      TZ,
    );
    expect(r.plataformas.meta_ads).toMatchObject({ pulados: 3, pendentes: 1, recusados: 0, enviados: 0 });
    expect(r.plataformas.meta_ads.motivos).toEqual([
      { motivo: "sem_atribuicao", total: 2 },
      { motivo: "anterior_a_configuracao", total: 1 },
    ]);
    expect(r.plataformas.google_ads.pulados).toBe(0);
  });

  it("rotuloDoMotivo traduz os códigos do lead e devolve o código desconhecido", () => {
    expect(rotuloDoMotivo("sem_atribuicao")).toBe("Sem identificador do anúncio");
    expect(rotuloDoMotivo("sem_contato")).toBe("Sem contato");
    expect(rotuloDoMotivo("plataforma_desconhecida")).toBe("Plataforma desconhecida");
    expect(rotuloDoMotivo("anterior_a_configuracao")).toBe("Antes da regra ser ligada");
    expect(rotuloDoMotivo("qualquer_coisa")).toBeUndefined();
  });
});
