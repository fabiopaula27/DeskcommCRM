import { describe, expect, it } from "vitest";

import { completarVazios, contratanteDoContato, type ContatoParaContrato } from "./contratante-do-contato";
import { dadosDoContratoSchema, parteVazia } from "./estrutura";

const base: ContatoParaContrato = {
  name: "Fabio",
  display_name: null,
  phone_number: "16999990000",
  email: "f@acme.com",
  street: "Rua A",
  number: "10",
  complement: "Sala 2",
  district: "Centro",
  city: "Franca",
  state: "SP",
  zip_code: "14400-000",
  custom_fields: { razao_social: "ACME LTDA", cnpj: "12.345.678/0001-90", cpf: "123.456.789-00" },
};

describe("contratanteDoContato", () => {
  it("monta o contratante completo", () => {
    expect(contratanteDoContato(base, [])).toEqual({
      nome: "ACME LTDA",
      documento: "12.345.678/0001-90",
      endereco: "Rua A, 10, Sala 2, Centro",
      cidade_uf: "Franca/SP",
      cep: "14400-000",
      telefone: "16999990000",
      email: "f@acme.com",
      representante_nome: "Fabio",
      representante_cpf: "123.456.789-00",
      nome_fantasia: "",
    });
  });
  it("sem razão social, o nome é o do contato", () => {
    expect(contratanteDoContato({ ...base, custom_fields: {} }, []).nome).toBe("Fabio");
  });
  it("sem razão social, o representante fica em branco (não repete o nome)", () => {
    expect(contratanteDoContato({ ...base, custom_fields: {} }, []).representante_nome).toBe("");
  });
  it("acha a razão social pelo rótulo da definição", () => {
    const p = contratanteDoContato({ ...base, custom_fields: { campo_x: "Beta SA" } }, [
      { key: "campo_x", label: "Razão Social", type: "text" },
    ]);
    expect(p.nome).toBe("Beta SA");
  });
  it("só cidade, sem UF", () => {
    expect(contratanteDoContato({ ...base, state: null }, []).cidade_uf).toBe("Franca");
  });
});

describe("completarVazios", () => {
  it("não sobrescreve o que foi digitado", () => {
    const puxado = contratanteDoContato(base, []);
    const r = completarVazios({ ...parteVazia(), nome: "Digitado", email: "  " }, puxado);
    expect(r.nome).toBe("Digitado");
    expect(r.email).toBe("f@acme.com");
    expect(r.documento).toBe("12.345.678/0001-90");
  });
});

describe("dadosDoContratoSchema", () => {
  it("contratante antigo sem representante_* ganha defaults vazios", () => {
    const antigo = { nome: "X", documento: "", endereco: "", cidade_uf: "", cep: "", telefone: "", email: "" };
    const r = dadosDoContratoSchema.parse({ contratante: antigo, contratado: antigo });
    expect(r.contratante.representante_nome).toBe("");
    expect(r.contratante.representante_cpf).toBe("");
  });
});
