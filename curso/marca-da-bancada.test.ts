import { describe, expect, it } from "vitest";

import { linhaDaMarca, marcaDaBancada } from "./marca-da-bancada";

const valido = {
  CURSO_MARCA_NOME: "Marca Teste",
  CURSO_MARCA_COR: "#7C3AED",
  CURSO_MARCA_LOGO: "https://exemplo.test/logo.png",
  CURSO_TEMA_VIOLETA: "ligado",
};

describe("marcaDaBancada", () => {
  it("sem nada, lança nomeando a primeira variável faltante", () => {
    expect(() => marcaDaBancada({})).toThrow(/CURSO_MARCA_NOME/);
  });
  it("nomeia CURSO_MARCA_COR quando só ela falta", () => {
    const { CURSO_MARCA_COR: _c, ...resto } = valido;
    expect(() => marcaDaBancada(resto)).toThrow(/CURSO_MARCA_COR/);
  });
  it("cor fora de #rrggbb lança", () => {
    expect(() => marcaDaBancada({ ...valido, CURSO_MARCA_COR: "roxo" })).toThrow(/CURSO_MARCA_COR/);
  });
  it("logo que não é https lança", () => {
    expect(() => marcaDaBancada({ ...valido, CURSO_MARCA_LOGO: "http://x.test/a.png" })).toThrow(/CURSO_MARCA_LOGO/);
    expect(() => marcaDaBancada({ ...valido, CURSO_MARCA_LOGO: "" })).toThrow(/CURSO_MARCA_LOGO/);
  });
  it("tema fora de ligado|desligado lança", () => {
    expect(() => marcaDaBancada({ ...valido, CURSO_TEMA_VIOLETA: "sim" })).toThrow(/CURSO_TEMA_VIOLETA/);
  });
  it("válido devolve a marca; ligado vira true, desligado false", () => {
    expect(marcaDaBancada(valido)).toEqual({
      nome: "Marca Teste",
      cor: "#7C3AED",
      logoUrl: "https://exemplo.test/logo.png",
      temaVioleta: true,
    });
    expect(marcaDaBancada({ ...valido, CURSO_TEMA_VIOLETA: "desligado" }).temaVioleta).toBe(false);
  });
});

describe("linhaDaMarca", () => {
  it("grava a cor em minúsculas (CHECK do banco) e o logo como caminho", () => {
    const m = marcaDaBancada(valido);
    const l = linhaDaMarca(m, "platform/00000000-0000-4000-8000-000000000000.png");
    expect(l).toMatchObject({
      id: 1,
      app_name: "Marca Teste",
      accent_hex: "#7c3aed",
      logo_path: "platform/00000000-0000-4000-8000-000000000000.png",
      logo_url: null,
      logo_dark_path: null,
      seeded_from_env: false,
    });
  });
});
