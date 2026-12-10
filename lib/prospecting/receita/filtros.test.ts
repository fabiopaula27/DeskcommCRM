import { describe, expect, it } from "vitest";
import { filtrosParaQuery, filtrosReceitaSchema, FILTROS_RECEITA_OCULTOS } from "./filtros";

describe("filtros da Receita", () => {
  it("aplica os padrões e serializa listas separadas por vírgula (formato que a API lê)", () => {
    const f = filtrosReceitaSchema.parse({ cnae: [4711302, 4712100], uf: ["SP"] });
    expect(f.situacao).toBe("ATIVA");
    expect(f.incluir_secundarios).toBe(false);
    const q = filtrosParaQuery(f);
    expect(q.get("cnae")).toBe("4711302,4712100");
    expect(q.get("uf")).toBe("SP");
    expect(q.get("situacao")).toBe("ATIVA");
    expect(q.has("mei")).toBe(false);
    expect(q.has("municipio")).toBe(false);
  });

  it("inclui booleanos e numéricos definidos", () => {
    const q = filtrosParaQuery(
      filtrosReceitaSchema.parse({ mei: false, tem_email: true, capital_social_min: 100 }),
    );
    expect(q.get("mei")).toBe("false");
    expect(q.get("tem_email")).toBe("true");
    expect(q.get("capital_social_min")).toBe("100");
  });

  it("recusa mínimo maior que máximo", () => {
    for (const par of ["capital_social", "idade", "score"]) {
      const r = filtrosReceitaSchema.safeParse({ [`${par}_min`]: 10, [`${par}_max`]: 5 });
      expect(r.success).toBe(false);
    }
  });

  it("expõe os filtros ocultos", () => {
    expect([...FILTROS_RECEITA_OCULTOS]).toEqual(["capital_social", "idade", "score"]);
  });
});
