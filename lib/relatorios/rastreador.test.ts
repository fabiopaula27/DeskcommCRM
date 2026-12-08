import { describe, expect, it } from "vitest";

import { diasDoPeriodo, resumirRastreador } from "./rastreador";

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
      leads: 1, cliques: 2, vendas: 1, receita_cents: 1000, enviados: 0, pendentes: 1, recusados: 1, extras: 1,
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
