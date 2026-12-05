import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { CHAVE_TEMA_DA_PLATAFORMA, linhaDaMarca, linhaDoTemaDaPlataforma, marcaDaBancada } from "./marca-da-bancada";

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

describe("linhaDoTemaDaPlataforma", () => {
  it("é a linha em claro que a tela Marca grava: chave, id da instalação, sem envelope", () => {
    const l = linhaDoTemaDaPlataforma("11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", new Date(0));
    expect(CHAVE_TEMA_DA_PLATAFORMA).toBe("APP_TEMA_DA_PLATAFORMA");
    expect(l).toEqual({
      chave: "APP_TEMA_DA_PLATAFORMA",
      valor: "11111111-1111-4111-8111-111111111111",
      eh_segredo: false,
      semeado_do_env: false,
      ciphertext: null,
      iv: null,
      tag: null,
      last4: null,
      updated_by: "22222222-2222-4222-8222-222222222222",
      updated_at: "1970-01-01T00:00:00.000Z",
    });
  });
});

describe("CURSO_MARCA_LOGO como arquivo local", () => {
  const arquivo = path.join(mkdtempSync(path.join(tmpdir(), "marca-")), "logo.png");
  writeFileSync(arquivo, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  it("aceita caminho absoluto de arquivo existente", () => {
    expect(marcaDaBancada({ ...valido, CURSO_MARCA_LOGO: arquivo }).logoUrl).toBe(arquivo);
  });
  it("recusa caminho relativo", () => {
    expect(() => marcaDaBancada({ ...valido, CURSO_MARCA_LOGO: "curso/logo.png" })).toThrow(/CURSO_MARCA_LOGO/);
  });
  it("recusa arquivo que não existe", () => {
    expect(() => marcaDaBancada({ ...valido, CURSO_MARCA_LOGO: arquivo + ".nao" })).toThrow(/CURSO_MARCA_LOGO/);
  });
  it("recusa http:// mesmo com caminho parecido", () => {
    expect(() => marcaDaBancada({ ...valido, CURSO_MARCA_LOGO: "http://exemplo.test/logo.png" })).toThrow(/CURSO_MARCA_LOGO/);
  });
});

describe("CURSO_MARCA_LOGO=nenhum", () => {
  it("aceita a palavra explícita e devolve logoUrl null; a linha fica sem logo_path", () => {
    const m = marcaDaBancada({ ...valido, CURSO_MARCA_LOGO: "nenhum" });
    expect(m.logoUrl).toBeNull();
    expect(linhaDaMarca(m, null).logo_path).toBeNull();
  });
  it("vazio ou ausente continua recusado, nomeando a variável", () => {
    expect(() => marcaDaBancada({ ...valido, CURSO_MARCA_LOGO: "" })).toThrow(/CURSO_MARCA_LOGO/);
    expect(() => marcaDaBancada({ ...valido, CURSO_MARCA_LOGO: undefined })).toThrow(/CURSO_MARCA_LOGO/);
  });
});
