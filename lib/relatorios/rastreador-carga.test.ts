import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { carregarDadosDoRastreador } from "./rastreador-carga";

function fake(dados: Record<string, unknown[]>, falhar?: string) {
  const filtros: [string, string, unknown][] = [];
  const cliente = {
    from: (tabela: string) => {
      const q: Record<string, unknown> = {};
      const fim = () => ({
        data: dados[tabela] ?? [],
        count: (dados[tabela] ?? []).length,
        error: falhar === tabela ? { message: "x" } : null,
      });
      for (const m of ["select", "gte", "lte", "limit"]) q[m] = () => q;
      q.eq = (col: string, val: unknown) => {
        filtros.push([tabela, col, val]);
        return q;
      };
      q.then = (r: (v: unknown) => unknown) => Promise.resolve(fim()).then(r);
      return q;
    },
  } as unknown as SupabaseClient;
  return { cliente, filtros };
}

const per = { orgId: "org-1", from: new Date("2026-11-26T03:00:00Z"), to: new Date("2026-11-27T03:00:00Z"), tz: "America/Sao_Paulo" };

describe("carregarDadosDoRastreador", () => {
  it("filtra toda leitura por organization_id e soma", async () => {
    const { cliente, filtros } = fake({
      contacts: [{ created_at: "2026-11-26T12:00:00Z", ad_platform: "meta_ads" }],
      ad_conversion_dispatches: [{ platform: "meta_ads", status: "sent", reason: null, event_name: "Lead" }],
      meta_ads_click_refs: [{ id: 1 }],
    });
    const r = await carregarDadosDoRastreador(cliente, per);
    expect(r?.leads).toBe(1);
    expect(r?.tipos.meta_ads).toEqual([{ evento: "Lead", rotulo: "Lead", total: 1 }]);
    const tabelas = new Set(filtros.filter((f) => f[1] === "organization_id" && f[2] === "org-1").map((f) => f[0]));
    for (const t of ["contacts", "crm_leads", "ad_conversion_dispatches", "google_ads_click_refs", "meta_ads_click_refs", "crm_stages", "google_ads_conversion_rules"])
      expect(tabelas.has(t)).toBe(true);
  });

  it("falha de leitura devolve null", async () => {
    const { cliente } = fake({}, "contacts");
    expect(await carregarDadosDoRastreador(cliente, per)).toBeNull();
  });
});
