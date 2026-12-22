// @vitest-environment node
//
// O ambiente é `node` (e não o jsdom da suíte) porque os casos do cabeçalho
// precisam LER o texto de dentro do PDF: em jsdom o `pdfjs-dist` que o
// `extractPdfText` usa abre o arquivo e devolve "no text" com
// `Bad FCHECK in flate stream` — o mesmo motor que extrai o PDF do RAG na
// produção. Nenhum caso deste arquivo toca DOM: o react-pdf renderiza igual
// nos dois ambientes.
import type * as PdfjsDist from "pdfjs-dist";
import type React from "react";
import { describe, expect, it } from "vitest";

import { extractPdfText } from "@/lib/ai/rag/extractors/pdf";

import type { DadosDoContrato, VisualSlug } from "../estrutura";
import { VISUAIS_PDF } from "./visuais";
import { blocosDoDocumento, renderDocumentoPdf, type DocumentoPdfInput } from "./pdf-do-documento";

const secao = (id: string) => ({ id, title: id, body: `corpo ${id}`, faltantes: [] });

const BASE: DocumentoPdfInput = {
  titulo: "Proposta de Teste",
  numero: 12,
  ano: 2026,
  versao: 1,
  destinatario: { nome: "Maria" },
  secoes: [secao("summary"), secao("investment"), secao("terms")],
  itens: [
    {
      descricao: "Site",
      quantidade: 1,
      precoUnitarioCents: 350000,
      descontoCents: 0,
      imagemUrl: null,
    },
  ],
  totalCents: 350000,
  moeda: "BRL",
  validUntil: "2026-10-16",
  condicoes: "50% no aceite",
  marca: { app_name: "Acme", accent_hex: null, logoUrl: null },
};

describe("blocosDoDocumento", () => {
  it("os itens entram logo depois da seção de investimento (§6.2 da spec de 21/09)", () => {
    expect(
      blocosDoDocumento(BASE.secoes).map((b) => (b.tipo === "itens" ? "itens" : b.secao.id)),
    ).toEqual(["summary", "investment", "itens", "terms"]);
  });

  it("modelo sem seção de investimento: itens no fim", () => {
    expect(
      blocosDoDocumento([secao("a"), secao("b")]).map((b) =>
        b.tipo === "itens" ? "itens" : b.secao.id,
      ),
    ).toEqual(["a", "b", "itens"]);
  });

  it("zero seções: só os itens", () => {
    expect(blocosDoDocumento([])).toEqual([{ tipo: "itens" }]);
  });
});

describe("renderDocumentoPdf", () => {
  it("gera um PDF (buffer não vazio) com cabeçalho, seções e itens", async () => {
    const buf = await renderDocumentoPdf(BASE);
    expect(buf.byteLength).toBeGreaterThan(0);
  });

  it("gera mesmo com ZERO seções e sem número (rascunho), sem lançar", async () => {
    const buf = await renderDocumentoPdf({
      ...BASE,
      secoes: [],
      numero: null,
      ano: null,
      condicoes: null,
      validUntil: null,
    });
    expect(buf.byteLength).toBeGreaterThan(0);
  });

  // C2 da spec de 27/09 — a prévia ("Ver como o cliente recebe") não aloca
  // número, e o lugar que ele ocuparia no cabeçalho DIZ que não existe: um
  // lugar em branco ali se lê como "o PDF saiu incompleto".
  it("previa: onde entraria 'Proposta 0000/AAAA' aparece 'Prévia — sem número'", async () => {
    const buf = await renderDocumentoPdf({ ...BASE, numero: null, ano: null, previa: true });
    const texto = await extractPdfText(buf);
    expect(texto).toContain("Prévia — sem número");
    expect(texto).not.toContain("Proposta 0012/2026");
  });

  it("sem prévia e sem número, o cabeçalho não inventa número nem aviso", async () => {
    const buf = await renderDocumentoPdf({ ...BASE, numero: null, ano: null });
    const texto = await extractPdfText(buf);
    expect(texto).not.toContain("Prévia — sem número");
    expect(texto).not.toContain("Proposta 0000");
  });
});

// Task 4 (spec de 15/12): registro de visuais, parcelas e contrato.

const SLUGS: VisualSlug[] = ["padrao", "executivo", "minimalista", "noturna"];

const parte = (nome: string) => ({
  nome,
  documento: "12.345.678/0001-90",
  endereco: "Rua A, 1",
  cidade_uf: "São Paulo/SP",
  cep: "01000-000",
  telefone: "11 99999-0000",
  email: "x@y.com",
  representante_nome: "",
  representante_cpf: "",
  nome_fantasia: "",
});
const CONTRATO: DadosDoContrato = {
  contratante: parte("Cliente SA"),
  contratado: parte("Fornecedor LTDA"),
  inicio: "2026-01-02",
  termino: "2026-12-31",
};
const PARCELAS = [
  {
    vencimento: "2026-01-02",
    valor_cents: 175000,
    forma: "boleto" as const,
    observacao: "Entrada",
  },
  { vencimento: "2026-02-02", valor_cents: 175000, forma: "pix" as const, observacao: null },
];

describe("visuais do PDF", () => {
  it("o registro tem exatamente os 4 slugs", () => {
    expect(Object.keys(VISUAIS_PDF).sort()).toEqual([...SLUGS].sort());
  });

  for (const visual of SLUGS) {
    it(`${visual}: gera um %PDF, com parcelas e como contrato`, async () => {
      const proposta = await renderDocumentoPdf({ ...BASE, visual, parcelas: PARCELAS });
      expect(proposta.subarray(0, 4).toString()).toBe("%PDF");
      const contrato = await renderDocumentoPdf({
        ...BASE,
        visual,
        tipoDocumento: "contrato",
        contrato: CONTRATO,
        cidadeData: "São Paulo/SP, 15 de dezembro de 2026",
        marca: { app_name: "Acme", accent_hex: "#ff0000", logoUrl: null },
      });
      expect(contrato.subarray(0, 4).toString()).toBe("%PDF");
    });
  }

  it("com 2 parcelas aparece DADOS DO PAGAMENTO e o vencimento DD/MM/AAAA", async () => {
    const texto = await extractPdfText(
      await renderDocumentoPdf({ ...BASE, visual: "minimalista", parcelas: PARCELAS }),
    );
    expect(texto).toContain("DADOS DO PAGAMENTO");
    expect(texto).toContain("02/02/2026");
    expect(texto).toContain("Boleto Bancário");
  });

  it("padrao também mostra as parcelas quando existem", async () => {
    const texto = await extractPdfText(await renderDocumentoPdf({ ...BASE, parcelas: PARCELAS }));
    expect(texto).toContain("DADOS DO PAGAMENTO");
  });

  it("contrato nº 18: título, partes e cláusulas numeradas", async () => {
    const texto = await extractPdfText(
      await renderDocumentoPdf({
        ...BASE,
        numero: 18,
        visual: "executivo",
        tipoDocumento: "contrato",
        contrato: CONTRATO,
        cidadeData: "São Paulo/SP, 15 de dezembro de 2026",
      }),
    );
    expect(texto).toContain("CONTRATO Nº 18");
    expect(texto).toContain("CONTRATANTE");
    expect(texto).toContain("CONTRATADO");
    // No Executivo o número da cláusula vem numa etiqueta antes do título.
    expect(texto).toMatch(/\b1\s+SERVIÇOS/);
    expect(texto).toMatch(/\b2\s+summary/);
    expect(texto).toContain("Cliente SA");
  });

  for (const visual of ["executivo", "minimalista"] as const) {
    it(`${visual}: proposta tem o título PROPOSTA COMERCIAL`, async () => {
      const texto = await extractPdfText(await renderDocumentoPdf({ ...BASE, visual }));
      expect(texto.toUpperCase()).toContain("PROPOSTA COMERCIAL");
    });
  }

  it("visual desconhecido cai no padrao", async () => {
    const texto = await extractPdfText(
      await renderDocumentoPdf({ ...BASE, visual: "inexistente" as VisualSlug }),
    );
    expect(texto).toContain("Proposta 0012/2026");
    expect(texto).not.toContain("PROPOSTA COMERCIAL");
  });
  const CONTRATO_INPUT = (visual: VisualSlug): DocumentoPdfInput => ({
    ...BASE,
    visual,
    tipoDocumento: "contrato",
    contrato: CONTRATO,
    parcelas: PARCELAS,
    cidadeData: "São Paulo/SP, 15 de dezembro de 2026",
  });

  for (const visual of SLUGS) {
    it(`${visual}: contrato não imprime "Válida até" e as assinaturas fecham o documento`, async () => {
      const texto = await extractPdfText(await renderDocumentoPdf(CONTRATO_INPUT(visual)));
      expect(texto).not.toContain("Válida até");
      const fim = texto.lastIndexOf("Fornecedor LTDA");
      for (const antes of ["DADOS DO PAGAMENTO", "Investimento", "Forma de pagamento"]) {
        const pos = texto.lastIndexOf(antes);
        if (pos >= 0) expect(pos).toBeLessThan(fim);
      }
    });
  }

  for (const visual of SLUGS) {
    it(`${visual}: proposta segue mostrando a validade`, async () => {
      // Espaço em branco normalizado: na Noturna rótulo e valor são linhas separadas do cartão.
      const texto = (await extractPdfText(await renderDocumentoPdf({ ...BASE, visual }))).replace(/\s+/g, " ");
      expect(texto).toContain("Válida até");
      // O padrao imprime a data como sempre imprimiu (ISO); os novos, DD/MM/AAAA.
      expect(texto).toContain(
        visual === "padrao" ? "Válida até 2026-10-16" : "Válida até 16/10/2026",
      );
    });
  }

  for (const visual of SLUGS.filter((v) => v !== "padrao")) {
    it(`${visual}: a página tem margem de topo (vale para a 2ª página em diante)`, () => {
      const doc = VISUAIS_PDF[visual](BASE) as React.ReactElement<{
        children:
          | React.ReactElement<{ style: { paddingTop?: number } }>
          | Array<React.ReactElement<{ style: { paddingTop?: number } }>>;
      }>;
      // A Noturna tem capa de faixa sangrada (sem margem de topo); a regra vale
      // para as páginas seguintes, que são o segundo <Page> do documento.
      const filhos = doc.props.children;
      const pagina = Array.isArray(filhos) ? filhos[1]! : filhos;
      expect(pagina.props.style.paddingTop ?? 0).toBeGreaterThanOrEqual(28);
    });
  }

  const CONTRATO_18 = (visual: VisualSlug): DocumentoPdfInput => ({
    ...BASE,
    numero: 18,
    visual,
    tipoDocumento: "contrato",
    contrato: CONTRATO,
    secoes: [secao("Objeto"), secao("investment"), secao("Prazo"), secao("Foro")],
    itens: [
      { descricao: "Campanha", quantidade: 1, precoUnitarioCents: 265000, descontoCents: 0 },
      { descricao: "Vídeo", quantidade: 1, precoUnitarioCents: 75000, descontoCents: 0 },
    ],
    totalCents: 340000,
    parcelas: [1, 2, 3, 4, 5].map((m) => ({
      vencimento: `2026-0${m}-02`,
      valor_cents: 68000,
      forma: "boleto" as const,
      observacao: null,
    })),
    cidadeData: "São Paulo/SP, 15 de dezembro de 2026",
  });

  for (const visual of ["executivo", "minimalista"] as const) {
    it(`${visual}: contrato nº 18 com 5 parcelas — título, partes, pagamento e assinaturas por último`, async () => {
      const buf = await renderDocumentoPdf(CONTRATO_18(visual));
      expect(buf.subarray(0, 4).toString()).toBe("%PDF");
      const texto = await extractPdfText(buf);
      const plano = texto.toUpperCase();
      expect(plano).toContain("CONTRATO Nº 18");
      expect(plano).toContain("CONTRATANTE");
      expect(plano).toContain("DADOS DO PAGAMENTO");
      expect(texto).toContain("02/05/2026");
      const assinatura = texto.lastIndexOf("Fornecedor LTDA");
      expect(texto.lastIndexOf("02/05/2026")).toBeLessThan(assinatura);
      expect(texto.lastIndexOf("corpo Foro")).toBeLessThan(assinatura);
    });

    it(`${visual}: o accent_hex da organização substitui o azul #2E6BD8`, () => {
      const com = JSON.stringify(
        expandir(
          VISUAIS_PDF[visual]({
            ...CONTRATO_18(visual),
            marca: { app_name: "Acme", accent_hex: "#ff0000", logoUrl: null },
          }),
        ),
      );
      expect(com).toContain("#ff0000");
      expect(com.toLowerCase()).not.toContain("#2e6bd8");
      const sem = JSON.stringify(expandir(VISUAIS_PDF[visual](CONTRATO_18(visual))));
      expect(sem.toLowerCase()).toContain("#2e6bd8");
    });
  }
});

describe("tabelas longas quebram entre páginas", () => {
  for (const visual of ["executivo", "minimalista"] as const) {
    it(`${visual}: contrato com 60 parcelas e 40 itens não corta a última linha`, async () => {
      const itens = Array.from({ length: 40 }, (_, i) => ({
        descricao: `Produto numero ${i + 1}`,
        quantidade: 1,
        precoUnitarioCents: 10000,
        descontoCents: 0,
      }));
      const parcelas = Array.from({ length: 60 }, (_, i) => ({
        vencimento: `${2027 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-10`,
        valor_cents: 6667,
        forma: "boleto" as const,
        observacao: i === 59 ? "Ultima parcela" : null,
      }));
      const buf = await renderDocumentoPdf({
        ...BASE,
        numero: 18,
        visual,
        tipoDocumento: "contrato",
        contrato: CONTRATO,
        itens,
        totalCents: 400000,
        parcelas,
        cidadeData: "São Paulo/SP, 15 de dezembro de 2026",
      });
      const texto = await extractPdfText(buf);
      const assinatura = texto.lastIndexOf("Fornecedor LTDA");
      for (const fim of ["Produto numero 40", "10/12/2031", "Ultima parcela"]) {
        expect(texto).toContain(fim);
        expect(texto.lastIndexOf(fim)).toBeLessThan(assinatura);
      }
      // Bloco `wrap={false}` maior que a página não some do texto extraído: o
      // react-pdf o espreme e as linhas se sobrepõem (ou saem da página).
      expect(await defeitosDeDesenho(buf)).toEqual([]);
    });
  }
});

/** Texto desenhado fora da página, ou sobre outra linha na mesma coluna. */
async function defeitosDeDesenho(buf: Buffer): Promise<string[]> {
  const pdfjs =
    (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as typeof PdfjsDist;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true }).promise;
  const defeitos: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const pagina = await doc.getPage(p);
    const altura = (pagina.view as number[])[3]!;
    const linhas: { x: number; y: number; h: number; t: string }[] = [];
    for (const item of (await pagina.getTextContent()).items) {
      if (!("str" in item) || !item.str.trim()) continue;
      const [, , , h, x, y] = item.transform as number[];
      if (y! < 0 || y! > altura) defeitos.push(`p${p} fora: ${item.str}`);
      linhas.push({ x: x!, y: y!, h: h!, t: item.str });
    }
    for (let i = 0; i < linhas.length; i++) {
      for (let j = i + 1; j < linhas.length; j++) {
        const a = linhas[i]!;
        const b = linhas[j]!;
        const dy = Math.abs(a.y - b.y);
        if (Math.abs(a.x - b.x) < 1 && dy > 0.5 && dy < Math.max(a.h, b.h)) {
          defeitos.push(`p${p} sobreposto: "${a.t}" × "${b.t}"`);
        }
      }
    }
  }
  return defeitos;
}

/** Expande componentes-função (puros, sem hooks) para que as cores apareçam na árvore. */
function expandir(no: unknown): unknown {
  if (Array.isArray(no)) return no.map(expandir);
  if (no === null || typeof no !== "object" || !("props" in no)) return no;
  const el = no as React.ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") {
    return expandir((el.type as (p: unknown) => unknown)(el.props));
  }
  const { children, render: _render, ...resto } = el.props;
  return { tipo: String(el.type), props: resto, filhos: expandir(children) };
}

describe("ordem do documento e logo fictícia (spec de 16/12)", () => {
  for (const visual of ["executivo", "minimalista"] as const) {
    it(`${visual}: serviços → pagamento → seções → assinaturas`, async () => {
      const texto = await extractPdfText(
        await renderDocumentoPdf({
          ...BASE,
          visual,
          numero: 18,
          tipoDocumento: "contrato",
          contrato: CONTRATO,
          parcelas: PARCELAS,
          secoes: [{ id: "observacoes", title: "OBSERVAÇÕES", body: "Texto da observação", faltantes: [] }],
          marca: { app_name: "Acme", accent_hex: null, logoUrl: null },
        }),
      );
      const iServicos = texto.indexOf("SERVIÇOS");
      const iItem = texto.indexOf("Site");
      const iPag = texto.indexOf("DADOS DO PAGAMENTO");
      const iObs = texto.indexOf("Texto da observação");
      const iAss = texto.lastIndexOf("Fornecedor LTDA");
      expect(iServicos).toBeGreaterThanOrEqual(0);
      expect(iServicos).toBeLessThan(iItem);
      expect(iItem).toBeLessThan(iPag);
      expect(iPag).toBeLessThan(iObs);
      expect(iObs).toBeLessThan(iAss);
      expect(texto).toContain("SUA LOGO");
    });

    it(`${visual}: sem itens e sem parcelas não mostra as tabelas e a seção aparece`, async () => {
      const texto = await extractPdfText(
        await renderDocumentoPdf({ ...BASE, visual, itens: [], parcelas: [], secoes: [secao("obs")] }),
      );
      expect(texto).not.toContain("DADOS DO PAGAMENTO");
      expect(texto).not.toContain("SERVIÇOS");
      expect(texto).toContain("corpo obs");
    });

    it(`${visual}: seção de investimento não reinsere os itens no meio`, async () => {
      const texto = await extractPdfText(await renderDocumentoPdf({ ...BASE, visual }));
      const ocorrencias = texto.split("Site").length - 1;
      expect(ocorrencias).toBe(1);
      expect(texto.indexOf("Site")).toBeLessThan(texto.indexOf("corpo summary"));
    });
  }
});

const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("logo da organização no PDF", () => {
  for (const visual of ["executivo", "minimalista"] as const) {
    it(`${visual}: com logo, mostra a imagem e não o quadro SUA LOGO`, async () => {
      const texto = await extractPdfText(
        await renderDocumentoPdf({ ...BASE, visual, marca: { app_name: "Acme", accent_hex: null, logoUrl: PNG_1X1 } }),
      );
      expect(texto).not.toContain("SUA LOGO");
    });
    it(`${visual}: sem logo, mostra o quadro SUA LOGO`, async () => {
      const texto = await extractPdfText(await renderDocumentoPdf({ ...BASE, visual }));
      expect(texto).toContain("SUA LOGO");
    });
  }
});
