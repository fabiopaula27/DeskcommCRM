import { describe, expect, it } from "vitest";

import { corAutomaticaDaEtiqueta, PALETA_DE_ETIQUETAS } from "./cor-da-etiqueta";

describe("cor automática da etiqueta", () => {
  it("é sempre a mesma para o mesmo nome (sem ligar para maiúsculas/espaços)", () => {
    expect(corAutomaticaDaEtiqueta("lead-vidracaria")).toBe(corAutomaticaDaEtiqueta(" Lead-Vidracaria "));
  });
  it("sai da paleta e nunca é o cinza (cinza = sem cor)", () => {
    for (const tag of ["vip", "orçamento", "lead-vidracaria", "a", "cliente novo"]) {
      const cor = corAutomaticaDaEtiqueta(tag);
      expect(PALETA_DE_ETIQUETAS).toContain(cor);
      expect(cor).not.toBe("#6f6f6f");
    }
  });
});
