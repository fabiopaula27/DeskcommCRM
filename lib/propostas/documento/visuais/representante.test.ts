// @vitest-environment node
//
// O representante do contratante sai nos 4 visuais, e some quando vazio.
import { describe, expect, it } from "vitest";

import { extractPdfText } from "@/lib/ai/rag/extractors/pdf";

import { parteVazia, type VisualSlug } from "../../estrutura";
import { renderDocumentoPdf, type DocumentoPdfInput } from "../pdf-do-documento";

const semEspacos = (t: string) => t.replace(/\s+/g, "");

function entrada(visual: VisualSlug, rep: { nome: string; cpf: string }): DocumentoPdfInput {
  return {
    titulo: "Contrato",
    numero: 1,
    ano: 2026,
    versao: 1,
    destinatario: { nome: "ACME" },
    secoes: [{ id: "objeto", title: "Objeto", body: "Texto.", faltantes: [] }],
    itens: [],
    totalCents: 0,
    moeda: "BRL",
    validUntil: null,
    condicoes: null,
    marca: { app_name: "Agência", accent_hex: null, logoUrl: null },
    tipoDocumento: "contrato",
    visual,
    contrato: {
      contratante: { ...parteVazia(), nome: "ACME LTDA", representante_nome: rep.nome, representante_cpf: rep.cpf },
      contratado: { ...parteVazia(), nome: "Agência", representante_nome: "Zé Contratado", representante_cpf: "999" },
      inicio: null,
      termino: null,
    },
    cidadeData: null,
  };
}

describe.each<VisualSlug>(["padrao", "executivo", "minimalista", "noturna"])("visual %s", (visual) => {
  it("mostra o representante do contratante", async () => {
    const texto = semEspacos(await extractPdfText(await renderDocumentoPdf(entrada(visual, { nome: "Fabio", cpf: "123.456.789-00" }))));
    // A Noturna mostra o representante num cartão próprio ("REPRESENTANTE"); as outras, numa linha.
    const esperado = visual === "noturna" ? "REPRESENTANTEFabioCPF123.456.789-00" : "Representante: Fabio, CPF 123.456.789-00";
    expect(texto).toContain(semEspacos(esperado));
    expect(texto).not.toContain(semEspacos("Zé Contratado"));
  }, 30_000);

  it("sem representante, nenhuma linha", async () => {
    const texto = semEspacos(await extractPdfText(await renderDocumentoPdf(entrada(visual, { nome: "", cpf: "" }))));
    expect(texto).not.toContain("Representante:");
    expect(texto).not.toContain("REPRESENTANTE");
  }, 30_000);
});
