import { describe, expect, it } from "vitest";

import { origemParaAMeta, vendaDeTodaOrigemLigada } from "./venda-de-toda-origem-na-meta";

describe("venda de toda origem na Meta", () => {
  it("ausente é desligado; só true liga", () => {
    expect(vendaDeTodaOrigemLigada(undefined)).toBe(false);
    expect(vendaDeTodaOrigemLigada({})).toBe(false);
    expect(vendaDeTodaOrigemLigada({ conversions: { meta_all_origins: "true" } })).toBe(false);
    expect(vendaDeTodaOrigemLigada({ conversions: { meta_all_origins: true } })).toBe(true);
  });

  it("lead que veio da Meta fica de fora (o envio normal já o reporta)", () => {
    expect(origemParaAMeta("meta_ads")).toBeNull();
  });

  it("lead do Google e lead sem anúncio vão, com a origem verdadeira", () => {
    expect(origemParaAMeta("google_ads")).toBe("google_ads");
    expect(origemParaAMeta(null)).toBe("outra");
    expect(origemParaAMeta(undefined)).toBe("outra");
  });
});
