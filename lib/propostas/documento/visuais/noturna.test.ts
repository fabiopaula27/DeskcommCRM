// @vitest-environment node
//
// Ambiente `node`: o texto do PDF é lido pelo mesmo extrator do RAG, que em
// jsdom não abre o arquivo (ver pdf-do-documento.test.ts).
import { describe, expect, it } from "vitest";

import { extractPdfText } from "@/lib/ai/rag/extractors/pdf";

import { VISUAIS, type DadosDoContrato } from "../../estrutura";
import { renderDocumentoPdf, type DocumentoPdfInput } from "../pdf-do-documento";
import { dividirItem, linhasDaClausula } from "./noturna";

const semEspacos = (t: string) => t.replace(/\s+/g, "");

const parte = (nome: string, documento: string) => ({
  nome,
  documento,
  endereco: "Rua Floriano Peixoto, 1268",
  cidade_uf: "Brodowski/SP",
  cep: "14.340-000",
  telefone: "(16) 99633-9666",
  email: "cliente@exemplo.com",
  representante_nome: "",
  representante_cpf: "",
  nome_fantasia: "",
});

const CONTRATO: DadosDoContrato = {
  contratante: parte("Antônio Carlos", "747.577.418-04"),
  contratado: parte("LA DA S. Passos Junior Marketing Digital – ME", "16.907.328/0001-26"),
  inicio: "2026-10-26",
  termino: "2027-03-02",
};

const BASE: DocumentoPdfInput = {
  titulo: "Prestação de serviços de marketing digital",
  numero: 88,
  ano: 2026,
  versao: 1,
  destinatario: { nome: "Antônio Carlos" },
  secoes: [
    { id: "objeto", title: "Objeto", body: "A CONTRATADA prestará serviços.\n\n- Executar com qualidade;\n- Entregar no prazo.", faltantes: [] },
  ],
  itens: [
    { descricao: "Campanha de performance (Meta)\nDesenvolvimento de até 10 artes.", quantidade: 1, precoUnitarioCents: 150000, descontoCents: 0 },
  ],
  totalCents: 150000,
  moeda: "BRL",
  validUntil: null,
  condicoes: null,
  marca: { app_name: "Agência Gestor da Web", accent_hex: null, logoUrl: null },
  tipoDocumento: "contrato",
  visual: "noturna",
  parcelas: [{ vencimento: "2026-11-23", valor_cents: 150000, forma: "pix", observacao: "1ª parcela" }],
  contrato: CONTRATO,
  cidadeData: "Brodowski/SP, 16 de novembro de 2026",
  vendedor: "Junior Aleixo Passos",
};

describe("visual Noturna", () => {
  it("aparece na lista de visuais com o nome Noturna", () => {
    expect(VISUAIS).toContainEqual({ slug: "noturna", nome: "Noturna" });
  });

  it("contrato: capa, serviços, pagamento, cláusulas e assinaturas no texto do PDF", async () => {
    const buf = await renderDocumentoPdf(BASE);
    const texto = await extractPdfText(buf);
    for (const trecho of [
      "Contrato nº 88",
      "Junior Aleixo Passos",
      "Partes do contrato",
      "Dados do cliente",
      "Serviços contratados",
      "Campanha de performance (Meta)",
      "VALOR TOTAL",
      "Dados do pagamento",
      "1ª parcela",
      "TERMO DE COMPROMISSO",
      "Objeto",
      "Executar com qualidade;",
      "De acordo",
      "Brodowski/SP, 16 de novembro de 2026.",
      "TESTEMUNHAS",
      "Página 1 de",
    ]) {
      // Rótulos com espaçamento entre letras saem do extrator como "V A L O R".
      expect(semEspacos(texto)).toContain(semEspacos(trecho));
    }
  }, 30_000);

  it("proposta: sem assinaturas nem testemunhas", async () => {
    const texto = await extractPdfText(
      await renderDocumentoPdf({ ...BASE, tipoDocumento: "proposta", contrato: null, cidadeData: null }),
    );
    expect(semEspacos(texto)).toContain(semEspacos("Proposta nº 88"));
    expect(semEspacos(texto)).not.toContain("TESTEMUNHAS");
  }, 30_000);
});

describe("dividirItem", () => {
  it("primeira linha é o título; o resto, a descrição", () => {
    expect(dividirItem("Atendente de IA\nConfigurado com automação.\nIntegração à Meta.")).toEqual({
      titulo: "Atendente de IA",
      descricao: "Configurado com automação.\nIntegração à Meta.",
    });
    expect(dividirItem("Só o título")).toEqual({ titulo: "Só o título", descricao: "" });
  });
});

describe("linhasDaClausula", () => {
  it("separa parágrafos e marcadores, descartando linhas vazias", () => {
    expect(linhasDaClausula("Primeiro.\n\n- um;\n• dois;\n* três\nÚltimo.")).toEqual([
      { tipo: "paragrafo", texto: "Primeiro." },
      { tipo: "marcador", texto: "um;" },
      { tipo: "marcador", texto: "dois;" },
      { tipo: "marcador", texto: "três" },
      { tipo: "paragrafo", texto: "Último." },
    ]);
  });
});

describe("visual Noturna — representante e nome fantasia", () => {
  const COM: DocumentoPdfInput = {
    ...BASE,
    contrato: {
      ...CONTRATO,
      contratante: { ...CONTRATO.contratante, representante_nome: "Ricardo Vogliatec", representante_cpf: "123.456.789-00" },
      contratado: { ...CONTRATO.contratado, nome_fantasia: "Agência Gestor da Web" },
    },
  };

  it("cartão Representante com nome, CPF e telefone; Contratada com nome fantasia; sem linha Empresa", async () => {
    const texto = semEspacos(await extractPdfText(await renderDocumentoPdf(COM)));
    for (const t of ["REPRESENTANTE", "Ricardo Vogliatec", "CPF 123.456.789-00", "(16) 99633-9666", "Agência Gestor da Web", "CNPJ 16.907.328/0001-26"]) {
      expect(texto).toContain(semEspacos(t));
    }
    expect(texto).not.toContain("EMPRESA");
    expect(texto).not.toContain(semEspacos("Representante: Ricardo"));
  }, 30_000);

  it("rodapé usa o nome fantasia", async () => {
    const texto = await extractPdfText(await renderDocumentoPdf({ ...COM, marca: { ...COM.marca, app_name: null } }));
    expect(semEspacos(texto)).toContain(semEspacos("Agência Gestor da Web · CNPJ 16.907.328/0001-26"));
  }, 30_000);
});
