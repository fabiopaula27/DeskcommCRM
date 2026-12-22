import { describe, expect, it } from "vitest";

import { parteVazia } from "../estrutura";
import { linhaDoRepresentante } from "./linha-do-representante";

describe("linhaDoRepresentante", () => {
  it("nome e CPF", () => {
    expect(linhaDoRepresentante({ ...parteVazia(), representante_nome: "Fabio", representante_cpf: "123.456.789-00" })).toBe(
      "Representante: Fabio, CPF 123.456.789-00",
    );
  });
  it("sem CPF omite o CPF", () => {
    expect(linhaDoRepresentante({ ...parteVazia(), representante_nome: "Fabio" })).toBe("Representante: Fabio");
  });
  it("vazio não tem linha", () => {
    expect(linhaDoRepresentante(parteVazia())).toBe("");
  });
});
