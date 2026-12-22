import { describe, expect, it } from "vitest";
import { ROTULO_DA_CLASSIFICACAO, classificar, notaDoPerfil } from "./nota";

describe("classificar", () => {
  it.each([
    [100, "excelente"],
    [90, "excelente"],
    [89.99, "muito_bom"],
    [80, "muito_bom"],
    [79.99, "bom"],
    [70, "bom"],
    [69.99, "precisa_melhorar"],
    [60, "precisa_melhorar"],
    [59.99, "critico"],
    [0, "critico"],
  ] as const)("%s → %s", (nota, esperado) => {
    expect(classificar(nota)).toBe(esperado);
  });

  it("tem rótulo para cada classificação", () => {
    expect(ROTULO_DA_CLASSIFICACAO).toEqual({
      excelente: "Excelente",
      muito_bom: "Muito bom",
      bom: "Bom",
      precisa_melhorar: "Precisa melhorar",
      critico: "Crítico",
    });
  });
});

describe("notaDoPerfil", () => {
  it("soma nota/10 × peso; critério ausente conta 0 e peso 0 é ignorado", () => {
    expect(notaDoPerfil({ comunicacao: 10, resolucao: 5 }, { comunicacao: 15, resolucao: 20, agilidade: 0 })).toBe(25);
  });
  it("arredonda a 2 casas", () => {
    expect(notaDoPerfil({ a: 3.333 }, { a: 15 })).toBe(5);
    expect(notaDoPerfil({ a: 7.77 }, { a: 15 })).toBe(11.66);
  });
});
