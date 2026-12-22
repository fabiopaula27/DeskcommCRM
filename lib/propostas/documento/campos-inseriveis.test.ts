import { describe, expect, it } from "vitest";

import { gruposDeCampos, secoesDoDocumentoComoLivres } from "./campos-inseriveis";

describe("secoesDoDocumentoComoLivres", () => {
  it("usa o texto bruto da seção livre, não o renderizado", () => {
    expect(
      secoesDoDocumentoComoLivres([
        { id: "obs", title: "OBS", body: "CNPJ 60.363.026/0001-26", bruto: "CNPJ {{contratante.documento}}" },
        { id: "m", title: "Do modelo", body: "texto do modelo" },
        { id: "obs", title: "duplicada", body: "x" },
      ]),
    ).toEqual([
      { id: "obs", titulo: "OBS", texto: "CNPJ {{contratante.documento}}" },
      { id: "m", titulo: "Do modelo", texto: "texto do modelo" },
    ]);
  });
});

describe("gruposDeCampos", () => {
  it("proposta comum não oferece campos do contrato", () => {
    expect(gruposDeCampos(false).map((g) => g.grupo)).toEqual(["Proposta"]);
    expect(gruposDeCampos(true).map((g) => g.grupo)).toEqual(["Contratante", "Contratado", "Contrato", "Proposta"]);
  });
});

describe("representante", () => {
  const caminhos = (grupo: string) => gruposDeCampos(true).find((g) => g.grupo === grupo)!.campos.map((c) => c.caminho);
  it("é só do contratante", () => {
    expect(caminhos("Contratante")).toContain("contratante.representante_nome");
    expect(caminhos("Contratante")).toContain("contratante.representante_cpf");
    expect(caminhos("Contratado")).not.toContain("contratado.representante_nome");
    expect(caminhos("Contratado")).toHaveLength(7);
  });
});
