import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { carregarRotulosDoRastreador } from "./rastreador-rotulos";

describe("carregarRotulosDoRastreador", () => {
  it("filtra as duas leituras por organization_id e monta os mapas", async () => {
    const filtros: [string, string, string][] = [];
    const dados: Record<string, unknown[]> = {
      crm_stages: [{ id: "e1", name: "Orçamento" }],
      google_ads_conversion_rules: [
        { event_name: "X", label: "Rótulo X" },
        { event_name: "X", label: "Duplicado" },
      ],
    };
    const fake = {
      from: (tabela: string) => ({
        select: () => ({
          eq: (col: string, val: string) => {
            filtros.push([tabela, col, val]);
            return Promise.resolve({ data: dados[tabela], error: null });
          },
        }),
      }),
    } as unknown as SupabaseClient;
    const r = await carregarRotulosDoRastreador(fake, "org-1");
    expect(filtros).toEqual([
      ["crm_stages", "organization_id", "org-1"],
      ["google_ads_conversion_rules", "organization_id", "org-1"],
    ]);
    expect(r.etapas.get("e1")).toBe("Orçamento");
    expect(r.regrasGoogle.get("X")).toBe("Rótulo X");
  });
});
