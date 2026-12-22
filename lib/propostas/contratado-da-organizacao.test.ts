import { describe, expect, it } from "vitest";

import { contratadoDaOrganizacao } from "./contratado-da-organizacao";

const org = {
  legal_name: "LA DA S. Passos Junior ME",
  display_name: "Junior",
  cnpj: "16.907.328/0001-26",
  trade_name: "Agência Gestor da Web",
  company_email: "contato@gestordaweb.com.br",
  company_phone: "(16) 99999-0000",
  company_address: "R. Armando Tarozo, 456",
  company_zip: "14000-000",
  company_city_uf: "Ribeirão Preto/SP",
};

describe("contratadoDaOrganizacao", () => {
  it("monta o contratado com todos os dados da empresa", () => {
    const p = contratadoDaOrganizacao(org);
    expect(p).toMatchObject({
      nome: "LA DA S. Passos Junior ME",
      documento: "16.907.328/0001-26",
      nome_fantasia: "Agência Gestor da Web",
      email: "contato@gestordaweb.com.br",
      telefone: "(16) 99999-0000",
      endereco: "R. Armando Tarozo, 456",
      cep: "14000-000",
      cidade_uf: "Ribeirão Preto/SP",
      representante_nome: "",
    });
  });
  it("campos vazios na organização ficam vazios; sem razão social usa o nome de exibição", () => {
    const p = contratadoDaOrganizacao({ legal_name: " ", display_name: "Junior", cnpj: null });
    expect(p.nome).toBe("Junior");
    expect(p.nome_fantasia).toBe("");
    expect(p.email).toBe("");
  });
});
