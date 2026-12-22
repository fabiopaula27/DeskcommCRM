// lib/propostas/documento/visuais/noturna.tsx
//
// Visual "Noturna" — reprodução do modelo "Modelos de contrato – Modelo Noturno"
// enviado pelo usuário em 18/12/2026. Medidas, cores e fontes foram tiradas do
// próprio PDF (A4, em pontos): faixa azul-noite #130D2F com linha em degradê
// azul→roxo, etiquetas numeradas lilás, tabelas de cabeçalho escuro, quadro
// "De acordo" e assinaturas com testemunhas.
//
// Estrutura em três <Page>: a capa (cabeçalho alto), serviços + pagamento, e
// termo/cláusulas/assinaturas (quebra sozinha). O cabeçalho baixo e o rodapé
// "Página X de Y" são `fixed` e se repetem em toda página a partir da segunda.
//
// Fontes: Inter (texto) e Plus Jakarta Sans (títulos), licença OFL, servidas de
// `public/fonts/pdf/` — o `public/` vai para a imagem (Dockerfile) e o
// `process.cwd()` é a raiz do app tanto no contêiner quanto nos testes.
import path from "node:path";

import {
  Defs,
  Document,
  type DocumentProps,
  Font,
  Image,
  LinearGradient,
  Page,
  Rect,
  Stop,
  StyleSheet,
  Svg,
  Text,
  View,
} from "@react-pdf/renderer";
import React from "react";

import type { Parte } from "../../estrutura";
import { formatarMoeda } from "../../moeda";
import { linhaDoRepresentante } from "../linha-do-representante";
import { dataBR, ehContrato, rotuloDaForma, type DocumentoPdfInput, type ItemDoPdf } from "./blocos";

// --- fontes ---

const PASTA_DAS_FONTES = path.join(process.cwd(), "public", "fonts", "pdf");
const fonte = (arquivo: string) => path.join(PASTA_DAS_FONTES, arquivo);

Font.register({
  family: "NoturnaTexto",
  fonts: [
    { src: fonte("inter-400.woff"), fontWeight: 400 },
    { src: fonte("inter-500.woff"), fontWeight: 500 },
    { src: fonte("inter-600.woff"), fontWeight: 600 },
  ],
});
Font.register({
  family: "NoturnaTitulo",
  fonts: [
    { src: fonte("jakarta-600.woff"), fontWeight: 600 },
    { src: fonte("jakarta-700.woff"), fontWeight: 700 },
    { src: fonte("jakarta-800.woff"), fontWeight: 800 },
  ],
});

// O modelo não hifeniza: palavra que não cabe desce inteira para a linha de baixo.
// (O registro é global no react-pdf, e vale também para os outros visuais.)
Font.registerHyphenationCallback((palavra) => [palavra]);

// --- tokens (amostrados do modelo) ---

const NOITE = "#130D2F";
const CARTAO_NOITE = "#1C1541";
const BORDA_NOITE = "#2B215C";
const ROTULO_NOITE = "#B5ADDF";
const CONTATO_NOITE = "#C8C2E6";
const SOBRETITULO_NOITE = "#A887FD";
const SOBRETITULO_BAIXO = "#B8AFE7";
const DEGRADE_INICIO = "#085CFF";
const DEGRADE_FIM = "#8A1DFE";

const ROXO = "#6E1EF1";
const ROXO_NUMERO = "#7117EC";
const ROXO_MARCADOR = "#7D2BFD";
const ROXO_TOTAL = "#4810C5";
const LILAS = "#F0EBFE";
const LILAS_CLARO = "#F5F1FF";
const BORDA_LILAS = "#E3DBFC";

const TINTA = "#120F26";
const TEXTO = "#2A2835";
const SECUNDARIO = "#3D3A4F";
const APAGADO = "#4B4956";
const ROTULO = "#6A6779";
const RODAPE = "#6C6A75";

const FUNDO_CARTAO = "#FCFBFF";
const BORDA = "#E5E4EF";
const DIVISOR = "#F0EEF8";
const DIVISOR_TABELA = "#E4E1F4";
const LINHA_TITULO = "#EEEBF5";

const LARGURA = 595.28;
const MARGEM = 42;
const ALTURA_FAIXA = 63;
const ALTURA_CAPA = 244;

const TEXTO_BASE = { fontFamily: "NoturnaTexto", fontWeight: 400 } as const;
const TITULO_BASE = { fontFamily: "NoturnaTitulo", fontWeight: 700 } as const;

const s = StyleSheet.create({
  pagina: { ...TEXTO_BASE, fontSize: 10, color: TEXTO, paddingHorizontal: MARGEM, paddingTop: ALTURA_FAIXA + 30, paddingBottom: 72 },
  capa: { ...TEXTO_BASE, fontSize: 10, color: TEXTO, paddingHorizontal: MARGEM, paddingTop: 0, paddingBottom: 72 },

  // cabeçalho alto (capa)
  faixaCapa: {
    marginHorizontal: -MARGEM,
    height: ALTURA_CAPA,
    backgroundColor: NOITE,
    paddingHorizontal: MARGEM,
    paddingTop: 29,
  },
  capaTopo: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  logoCapa: { height: 44, maxWidth: 200, objectFit: "contain", marginTop: 8 },
  marcaTextoCapa: { ...TITULO_BASE, fontSize: 15, color: "#FFFFFF", marginTop: 12 },
  contatos: { alignItems: "flex-end" },
  telefone: { fontWeight: 600, fontSize: 9.3, color: "#FFFFFF", lineHeight: 1.55 },
  contato: { fontSize: 9.1, color: CONTATO_NOITE, lineHeight: 1.55, textAlign: "right" },
  sobretitulo: { fontWeight: 600, fontSize: 8.4, letterSpacing: 1.9, color: SOBRETITULO_NOITE, marginTop: 20 },
  tituloCapa: { ...TITULO_BASE, fontWeight: 800, fontSize: 31, color: "#FFFFFF", marginTop: 5 },
  cartoes: { flexDirection: "row", marginTop: 17 },
  cartao: {
    flex: 1,
    height: 43,
    backgroundColor: CARTAO_NOITE,
    borderWidth: 1,
    borderColor: BORDA_NOITE,
    borderRadius: 7,
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  cartaoRotulo: { fontSize: 8.4, color: ROTULO_NOITE },
  cartaoValor: { ...TITULO_BASE, fontSize: 11.8, color: "#FFFFFF", marginTop: 3 },

  // cabeçalho baixo (demais páginas)
  faixa: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: ALTURA_FAIXA,
    backgroundColor: NOITE,
    paddingHorizontal: MARGEM,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  logoFaixa: { height: 24, maxWidth: 135, objectFit: "contain" },
  marcaTextoFaixa: { ...TITULO_BASE, fontSize: 11, color: "#FFFFFF" },
  faixaDireita: { alignItems: "flex-end" },
  faixaSobretitulo: { fontWeight: 500, fontSize: 8.4, letterSpacing: 1.5, color: SOBRETITULO_BAIXO },
  faixaTitulo: { ...TITULO_BASE, fontSize: 12.4, color: "#FFFFFF", marginTop: 3 },
  degradeFaixa: { position: "absolute", top: ALTURA_FAIXA, left: 0, right: 0 },

  // títulos de seção
  secao: { flexDirection: "row", alignItems: "center", marginBottom: 13 },
  etiqueta: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: LILAS,
    alignItems: "center",
    justifyContent: "center",
  },
  etiquetaTexto: { ...TITULO_BASE, fontSize: 9.6, color: "#6A1BF1" },
  secaoTitulo: { ...TITULO_BASE, fontSize: 14.4, color: TINTA, marginLeft: 9 },
  secaoLinha: { flex: 1, height: 1, backgroundColor: LINHA_TITULO, marginLeft: 10 },

  // partes
  partes: { flexDirection: "row", marginBottom: 30 },
  parte: {
    flex: 1,
    minHeight: 137,
    borderWidth: 1,
    borderColor: BORDA,
    backgroundColor: FUNDO_CARTAO,
    borderRadius: 10,
    paddingHorizontal: 17,
    paddingVertical: 15,
  },
  parteRotulo: { fontWeight: 600, fontSize: 8, letterSpacing: 1.3, color: ROXO },
  parteNome: { ...TITULO_BASE, fontSize: 11.4, color: TINTA, marginTop: 5, lineHeight: 1.25 },
  parteLinha: { fontSize: 9.9, color: SECUNDARIO, marginTop: 6, lineHeight: 1.5 },

  // dados do cliente
  quadro: { borderWidth: 1, borderColor: BORDA, backgroundColor: FUNDO_CARTAO, borderRadius: 10 },
  quadroLinha: { flexDirection: "row", paddingHorizontal: 14, paddingTop: 12, paddingBottom: 12 },
  quadroDivisor: { borderTopWidth: 1, borderTopColor: DIVISOR },
  quadroCelula: { width: "50%", paddingRight: 10 },
  quadroRotulo: { fontWeight: 600, fontSize: 8, letterSpacing: 1.3, color: ROTULO },
  quadroValor: { fontSize: 10.8, color: TINTA, marginTop: 5 },

  // tabelas
  tabela: { borderWidth: 1, borderColor: BORDA, borderRadius: 10, marginBottom: 28 },
  cabecalho: {
    flexDirection: "row",
    backgroundColor: NOITE,
    borderTopLeftRadius: 9,
    borderTopRightRadius: 9,
    paddingHorizontal: 11,
    height: 29,
    alignItems: "center",
  },
  th: { fontWeight: 600, fontSize: 8.3, letterSpacing: 1.1, color: "#FFFFFF" },
  linha: { flexDirection: "row", paddingHorizontal: 11, paddingTop: 13, paddingBottom: 13 },
  linhaDivisor: { borderTopWidth: 1, borderTopColor: DIVISOR_TABELA },
  numeroItem: { ...TITULO_BASE, fontSize: 9.4, color: ROXO_NUMERO },
  servicoTitulo: { ...TITULO_BASE, fontSize: 10.3, color: TINTA, lineHeight: 1.3 },
  servicoDescricao: { fontSize: 9.4, color: SECUNDARIO, lineHeight: 1.55, marginTop: 2 },
  celula: { fontSize: 9.4, color: SECUNDARIO },
  celulaForte: { fontWeight: 600, fontSize: 9.4, color: TINTA },
  celulaApagada: { fontSize: 9.4, color: ROTULO },
  totalFaixa: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: LILAS_CLARO,
    borderTopWidth: 1,
    borderTopColor: DIVISOR_TABELA,
    borderBottomLeftRadius: 9,
    borderBottomRightRadius: 9,
    paddingHorizontal: 14,
    height: 40,
  },
  totalRotulo: { fontWeight: 600, fontSize: 8.8, letterSpacing: 1.3, color: ROXO_TOTAL },
  totalValor: { ...TITULO_BASE, fontSize: 16.4, color: "#130B2C" },

  // termo e cláusulas
  termoSobretitulo: { fontWeight: 600, fontSize: 8.4, letterSpacing: 1.9, color: ROXO },
  termoTitulo: { ...TITULO_BASE, fontSize: 19, color: TINTA, marginTop: 6, lineHeight: 1.25 },
  termoIntro: { fontSize: 10.4, color: APAGADO, marginTop: 8, lineHeight: 1.6 },
  clausula: { flexDirection: "row", marginBottom: 22 },
  clausulaCorpo: { flex: 1, marginLeft: 13.5 },
  clausulaTitulo: { ...TITULO_BASE, fontSize: 11.8, color: TINTA, marginTop: 4, lineHeight: 1.3 },
  paragrafo: { fontSize: 10.4, color: TEXTO, lineHeight: 1.7, marginTop: 7 },
  marcador: { flexDirection: "row", marginTop: 7 },
  bolinha: { width: 4.5, height: 4.5, borderRadius: 2.25, backgroundColor: ROXO_MARCADOR, marginTop: 6.5 },
  marcadorTexto: { flex: 1, fontSize: 10.4, color: TEXTO, lineHeight: 1.7, marginLeft: 9 },

  // de acordo e assinaturas
  acordo: {
    backgroundColor: LILAS_CLARO,
    borderWidth: 1,
    borderColor: BORDA_LILAS,
    borderRadius: 12,
    paddingHorizontal: 25,
    paddingVertical: 22,
    marginTop: 8,
  },
  acordoTitulo: { ...TITULO_BASE, fontSize: 13.6, color: "#120D2A" },
  acordoTexto: { fontSize: 10.4, color: TEXTO, lineHeight: 1.7, marginTop: 8 },
  acordoData: { ...TITULO_BASE, fontSize: 11.4, color: TINTA, marginTop: 10 },
  assinaturas: { flexDirection: "row", justifyContent: "space-between", marginTop: 80 },
  assinatura: { width: 237.5 },
  traco: { height: 1, backgroundColor: "#130E2C" },
  assinaturaRotulo: { fontWeight: 600, fontSize: 8, letterSpacing: 1.3, color: ROXO, marginTop: 12 },
  assinaturaNome: { ...TITULO_BASE, fontSize: 11.4, color: TINTA, marginTop: 4, lineHeight: 1.25 },
  assinaturaLinha: { fontSize: 9.4, color: APAGADO, marginTop: 5, lineHeight: 1.4 },
  testemunhas: { fontWeight: 600, fontSize: 8.4, letterSpacing: 1.6, color: "#69667B", marginTop: 38 },
  testemunhasLinha: { flexDirection: "row", justifyContent: "space-between", marginTop: 48 },

  // rodapé
  rodape: {
    position: "absolute",
    left: MARGEM,
    right: MARGEM,
    bottom: 22,
    borderTopWidth: 1,
    borderTopColor: "#E5E4EE",
    paddingTop: 9,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  rodapeTexto: { fontSize: 8.5, color: RODAPE },
  rodapeEsquerda: { fontSize: 8.5, color: RODAPE, maxWidth: "58%", maxLines: 1, textOverflow: "ellipsis" },
});

// --- regras puras (testadas) ---

/** Primeira linha do item é o título; o resto (se houver) é a descrição. */
export function dividirItem(descricao: string): { titulo: string; descricao: string } {
  const linhas = descricao.split(/\r?\n/);
  const titulo = (linhas.shift() ?? "").trim();
  return { titulo, descricao: linhas.join("\n").trim() };
}

export type LinhaDaClausula = { tipo: "paragrafo" | "marcador"; texto: string };

/** Cada linha não vazia vira um parágrafo; "- ", "• ", "* " ou "– " no início vira marcador. */
export function linhasDaClausula(corpo: string): LinhaDaClausula[] {
  const saida: LinhaDaClausula[] = [];
  for (const bruta of corpo.split(/\r?\n/)) {
    const linha = bruta.trim();
    if (!linha) continue;
    const m = /^[-•*–]\s+(.*)$/.exec(linha);
    saida.push(m ? { tipo: "marcador", texto: m[1]!.trim() } : { tipo: "paragrafo", texto: linha });
  }
  return saida;
}

// --- auxiliares ---

const doisDigitos = (n: number) => String(n).padStart(2, "0");

function rotuloDoDocumentoFiscal(doc: string): string {
  const digitos = doc.replace(/\D/g, "").length;
  if (digitos === 14) return "CNPJ";
  if (digitos === 11) return "CPF";
  return "CPF/CNPJ";
}

function comRotulo(doc: string): string {
  return doc.trim() ? `${rotuloDoDocumentoFiscal(doc)} ${doc.trim()}` : "";
}

function nomeDoDocumento(d: DocumentoPdfInput): string {
  const tipo = ehContrato(d) ? "Contrato" : "Proposta";
  if (d.previa || d.numero === null) return `${tipo} (prévia)`;
  return `${tipo} nº ${d.numero}`;
}

function totalDoItem(it: ItemDoPdf): number {
  return Math.max(0, it.quantidade * it.precoUnitarioCents - it.descontoCents);
}

const ou = (v: string | null | undefined) => (v && v.trim() ? v.trim() : "—");

// --- peças ---

function Degrade(): React.ReactElement {
  return (
    <Svg width={LARGURA} height={3}>
      <Defs>
        <LinearGradient id="noturnaDegrade" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor={DEGRADE_INICIO} />
          <Stop offset="1" stopColor={DEGRADE_FIM} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width={LARGURA} height="3" fill="url(#noturnaDegrade)" />
    </Svg>
  );
}

function Marca({ d, capa }: { d: DocumentoPdfInput; capa: boolean }): React.ReactElement {
  if (d.marca.logoUrl) {
    return <Image src={d.marca.logoUrl} style={capa ? s.logoCapa : s.logoFaixa} />;
  }
  return <Text style={capa ? s.marcaTextoCapa : s.marcaTextoFaixa}>{d.marca.app_name ?? ""}</Text>;
}

function Faixa({ d, rotulo }: { d: DocumentoPdfInput; rotulo: (pagina: number, total: number) => string }): React.ReactElement {
  return (
    <>
      <View style={s.faixa} fixed>
        <Marca d={d} capa={false} />
        <View style={s.faixaDireita}>
          <Text style={s.faixaSobretitulo} render={({ pageNumber, totalPages }) => rotulo(pageNumber, totalPages)} />
          <Text style={s.faixaTitulo}>{nomeDoDocumento(d)}</Text>
        </View>
      </View>
      <View style={s.degradeFaixa} fixed>
        <Degrade />
      </View>
    </>
  );
}

/** Nome fantasia do contratado; sem ele, o nome da marca quando difere da razão social. */
function nomeFantasia(fantasia: string | undefined, razao: string, marca: string | null | undefined): string {
  const f = (fantasia ?? "").trim();
  if (f) return f;
  return marca && marca !== razao ? marca : "";
}

function Rodape({ d }: { d: DocumentoPdfInput }): React.ReactElement {
  const doc = d.contrato?.contratado.documento.trim();
  const fantasia = d.contrato?.contratado.nome_fantasia?.trim();
  const esquerda = [fantasia || d.marca.app_name || d.contrato?.contratado.nome || "", doc ? comRotulo(doc) : ""]
    .filter(Boolean)
    .join(" · ");
  return (
    <View style={s.rodape} fixed>
      <Text style={s.rodapeEsquerda}>{esquerda}</Text>
      <Text
        style={s.rodapeTexto}
        render={({ pageNumber, totalPages }) => `${nomeDoDocumento(d)} · Página ${pageNumber} de ${totalPages}`}
      />
    </View>
  );
}

function TituloDeSecao({ numero, titulo }: { numero: number; titulo: string }): React.ReactElement {
  return (
    <View style={s.secao} minPresenceAhead={80} wrap={false}>
      <View style={s.etiqueta}>
        <Text style={s.etiquetaTexto}>{doisDigitos(numero)}</Text>
      </View>
      <Text style={s.secaoTitulo}>{titulo}</Text>
      <View style={s.secaoLinha} />
    </View>
  );
}

function CartaoDaParte({
  rotulo,
  nome,
  linhas,
  lado,
}: {
  rotulo: string;
  nome: string;
  linhas: string[];
  lado: "esquerda" | "direita";
}): React.ReactElement {
  return (
    <View style={[s.parte, lado === "esquerda" ? { marginRight: 6.25 } : { marginLeft: 6.25 }]}>
      <Text style={s.parteRotulo}>{rotulo}</Text>
      <Text style={s.parteNome}>{ou(nome)}</Text>
      {linhas.filter(Boolean).map((l, i) => (
        <Text key={i} style={s.parteLinha}>
          {l}
        </Text>
      ))}
    </View>
  );
}

function Quadro({ pares }: { pares: Array<[string, string, string, string]> }): React.ReactElement {
  return (
    <View style={s.quadro} wrap={false}>
      {pares.map(([r1, v1, r2, v2], i) => (
        <View key={i} style={i === 0 ? s.quadroLinha : [s.quadroLinha, s.quadroDivisor]}>
          <View style={s.quadroCelula}>
            <Text style={s.quadroRotulo}>{r1}</Text>
            <Text style={s.quadroValor}>{ou(v1)}</Text>
          </View>
          <View style={s.quadroCelula}>
            {r2 ? (
              <>
                <Text style={s.quadroRotulo}>{r2}</Text>
                <Text style={s.quadroValor}>{ou(v2)}</Text>
              </>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

// Larguras das colunas (somam a largura interna da tabela, 511 − 22 de respiro).
const COL_ITEM = 48;
const COL_QTD = 34;
const COL_UNIT = 92;
const COL_TOTAL = 92;

function TabelaDeServicos({ d }: { d: DocumentoPdfInput }): React.ReactElement {
  return (
    <View style={s.tabela}>
      <View style={s.cabecalho}>
        <Text style={[s.th, { width: COL_ITEM }]}>ITEM</Text>
        <Text style={[s.th, { flex: 1 }]}>SERVIÇO</Text>
        <Text style={[s.th, { width: COL_QTD, textAlign: "center" }]}>QTD.</Text>
        <Text style={[s.th, { width: COL_UNIT, textAlign: "right" }]}>UNITÁRIO</Text>
        <Text style={[s.th, { width: COL_TOTAL, textAlign: "right" }]}>TOTAL</Text>
      </View>
      {d.itens.map((it, i) => {
        const { titulo, descricao } = dividirItem(it.descricao);
        return (
          <View key={i} style={i === 0 ? s.linha : [s.linha, s.linhaDivisor]} wrap={false}>
            <Text style={[s.numeroItem, { width: COL_ITEM }]}>{doisDigitos(i + 1)}</Text>
            <View style={{ flex: 1, paddingRight: 14 }}>
              <Text style={s.servicoTitulo}>{titulo}</Text>
              {descricao ? <Text style={s.servicoDescricao}>{descricao}</Text> : null}
            </View>
            <Text style={[s.celula, { width: COL_QTD, textAlign: "center" }]}>{it.quantidade}</Text>
            <Text style={[s.celula, { width: COL_UNIT, textAlign: "right" }]}>
              {formatarMoeda(it.precoUnitarioCents, d.moeda)}
            </Text>
            <Text style={[s.celulaForte, { width: COL_TOTAL, textAlign: "right" }]}>
              {formatarMoeda(totalDoItem(it), d.moeda)}
            </Text>
          </View>
        );
      })}
      <View style={s.totalFaixa} wrap={false}>
        <Text style={s.totalRotulo}>VALOR TOTAL</Text>
        <Text style={s.totalValor}>{formatarMoeda(d.totalCents, d.moeda)}</Text>
      </View>
    </View>
  );
}

function TabelaDePagamento({ d }: { d: DocumentoPdfInput }): React.ReactElement {
  const parcelas = d.parcelas ?? [];
  const larguras = [98, 132, 155];
  return (
    <View style={s.tabela} wrap={false}>
      <View style={s.cabecalho}>
        <Text style={[s.th, { width: larguras[0] }]}>VENCIMENTO</Text>
        <Text style={[s.th, { width: larguras[1] }]}>VALOR DA PARCELA</Text>
        <Text style={[s.th, { width: larguras[2] }]}>FORMA DE PAGAMENTO</Text>
        <Text style={[s.th, { flex: 1 }]}>OBSERVAÇÃO</Text>
      </View>
      {parcelas.map((p, i) => (
        <View
          key={i}
          style={i === 0 ? [s.linha, { paddingTop: 12, paddingBottom: 12 }] : [s.linha, s.linhaDivisor, { paddingTop: 12, paddingBottom: 12 }]}
        >
          <Text style={[s.celulaForte, { width: larguras[0] }]}>{dataBR(p.vencimento)}</Text>
          <Text style={[s.celula, { width: larguras[1] }]}>{formatarMoeda(p.valor_cents, d.moeda)}</Text>
          <Text style={[s.celula, { width: larguras[2] }]}>{rotuloDaForma(p.forma).toUpperCase()}</Text>
          <Text style={[s.celulaApagada, { flex: 1 }]}>{p.observacao ?? ""}</Text>
        </View>
      ))}
    </View>
  );
}

function Clausula({ numero, titulo, corpo }: { numero: number; titulo: string; corpo: string }): React.ReactElement {
  const linhas = linhasDaClausula(corpo);
  return (
    <View style={s.clausula}>
      <View style={s.etiqueta}>
        <Text style={s.etiquetaTexto}>{doisDigitos(numero)}</Text>
      </View>
      <View style={s.clausulaCorpo}>
        <Text style={s.clausulaTitulo} minPresenceAhead={40}>
          {titulo}
        </Text>
        {linhas.map((l, i) =>
          l.tipo === "marcador" ? (
            <View key={i} style={s.marcador} wrap={false}>
              <View style={s.bolinha} />
              <Text style={s.marcadorTexto}>{l.texto}</Text>
            </View>
          ) : (
            <Text key={i} style={s.paragrafo}>
              {l.texto}
            </Text>
          ),
        )}
      </View>
    </View>
  );
}

function Assinatura({ rotulo, nome, linhas }: { rotulo: string; nome: string; linhas: string[] }): React.ReactElement {
  return (
    <View style={s.assinatura}>
      <View style={s.traco} />
      <Text style={s.assinaturaRotulo}>{rotulo}</Text>
      <Text style={s.assinaturaNome}>{ou(nome)}</Text>
      {linhas.filter(Boolean).map((l, i) => (
        <Text key={i} style={s.assinaturaLinha}>
          {l}
        </Text>
      ))}
    </View>
  );
}

function Testemunha({ n }: { n: number }): React.ReactElement {
  return (
    <View style={s.assinatura}>
      <View style={s.traco} />
      <Text style={[s.assinaturaLinha, { marginTop: 12 }]}>{`Testemunha ${n} · Nome:`}</Text>
      <Text style={[s.assinaturaLinha, { marginTop: 8 }]}>CPF:</Text>
    </View>
  );
}

// --- capa ---

function Capa({ d }: { d: DocumentoPdfInput }): React.ReactElement {
  const contrato = ehContrato(d) ? (d.contrato ?? null) : null;
  const contratado: Parte | null = contrato?.contratado ?? null;
  const contratante: Parte | null = contrato?.contratante ?? null;
  const representante = (contratante?.representante_nome ?? "").trim();
  const enderecoDoContratado = contratado
    ? [contratado.endereco.trim(), contratado.cidade_uf.trim()].filter(Boolean).join(" · ")
    : "";
  const cartoes: Array<[string, string]> = contrato
    ? [
        ["Início", ou(dataBR(contrato.inicio))],
        ["Término", ou(dataBR(contrato.termino))],
        ["Vendedor", ou(d.vendedor)],
      ]
    : [
        ["Destinatário", ou(d.destinatario.nome)],
        ["Válida até", ou(dataBR(d.validUntil))],
        ["Vendedor", ou(d.vendedor)],
      ];
  let secao = 0;

  return (
    <Page size="A4" style={s.capa}>
      <View style={s.faixaCapa}>
        <View style={s.capaTopo}>
          <Marca d={d} capa />
          {contratado ? (
            <View style={s.contatos}>
              {contratado.telefone.trim() ? <Text style={s.telefone}>{contratado.telefone.trim()}</Text> : null}
              {contratado.email.trim() ? <Text style={s.contato}>{contratado.email.trim()}</Text> : null}
              {enderecoDoContratado ? <Text style={s.contato}>{enderecoDoContratado}</Text> : null}
              {contratado.documento.trim() ? <Text style={s.contato}>{comRotulo(contratado.documento)}</Text> : null}
            </View>
          ) : null}
        </View>
        <Text style={s.sobretitulo}>{contrato ? "CONTRATO DE PRESTAÇÃO DE SERVIÇOS" : "PROPOSTA COMERCIAL"}</Text>
        <Text style={s.tituloCapa}>{nomeDoDocumento(d)}</Text>
        <View style={s.cartoes}>
          {cartoes.map(([rotulo, valor], i) => (
            <View key={rotulo} style={[s.cartao, i > 0 ? { marginLeft: 9 } : {}]}>
              <Text style={s.cartaoRotulo}>{rotulo}</Text>
              <Text style={s.cartaoValor}>{valor}</Text>
            </View>
          ))}
        </View>
      </View>
      <View style={{ marginHorizontal: -MARGEM, marginBottom: 30 }}>
        <Degrade />
      </View>

      <TituloDeSecao numero={++secao} titulo={contrato ? "Partes do contrato" : "Partes"} />
      <View style={s.partes}>
          <CartaoDaParte
            lado="esquerda"
            rotulo={contrato ? "CONTRATADA" : "EMITENTE"}
            nome={contratado?.nome || d.marca.app_name || ""}
            linhas={[
              contratado ? nomeFantasia(contratado.nome_fantasia, contratado.nome, d.marca.app_name) : "",
              contratado ? comRotulo(contratado.documento) : "",
            ]}
          />
          <CartaoDaParte
            lado="direita"
            rotulo={representante ? "REPRESENTANTE" : contrato ? "CONTRATANTE" : "DESTINATÁRIO"}
            nome={representante || contratante?.nome || d.destinatario.nome}
            linhas={
              representante && contratante
                ? [contratante.representante_cpf.trim() ? `CPF ${contratante.representante_cpf.trim()}` : "", contratante.telefone.trim()]
                : contratante
                  ? [comRotulo(contratante.documento), contratante.telefone.trim(), contratante.email.trim(), linhaDoRepresentante(contratante)]
                  : []
            }
          />
      </View>

      {contratante ? (
        <>
          <TituloDeSecao numero={++secao} titulo="Dados do cliente" />
          <Quadro
            pares={[
              ["CLIENTE", contratante.nome, "CPF / CNPJ", contratante.documento],
              ["TELEFONE", contratante.telefone, "E-MAIL", contratante.email],
              ["ENDEREÇO", contratante.endereco, "CEP", contratante.cep],
              ["CIDADE / ESTADO", contratante.cidade_uf, "", ""],
            ]}
          />
        </>
      ) : null}
      <Rodape d={d} />
    </Page>
  );
}

// --- documento ---

export function VisualNoturna(d: DocumentoPdfInput): React.ReactElement<DocumentProps> {
  const contrato = ehContrato(d) ? (d.contrato ?? null) : null;
  const primeiraSecao = contrato ? 3 : 2;
  const clausulas = d.secoes.filter((sec) => sec.body.trim() || sec.title.trim());
  const temParcelas = (d.parcelas ?? []).length > 0;

  return (
    <Document title={nomeDoDocumento(d)}>
      <Capa d={d} />

      <Page size="A4" style={s.pagina}>
        <Faixa d={d} rotulo={() => "SERVIÇOS E PAGAMENTO"} />
        <TituloDeSecao numero={primeiraSecao} titulo="Serviços contratados" />
        <TabelaDeServicos d={d} />
        {temParcelas ? (
          <>
            <TituloDeSecao numero={primeiraSecao + 1} titulo="Dados do pagamento" />
            <TabelaDePagamento d={d} />
          </>
        ) : null}
        <Rodape d={d} />
      </Page>

      {clausulas.length > 0 || contrato ? (
        <Page size="A4" style={s.pagina}>
          <Faixa
            d={d}
            rotulo={(pagina, total) =>
              contrato && pagina === total ? "CLÁUSULAS E ASSINATURAS" : contrato ? "TERMO DE COMPROMISSO" : "CONDIÇÕES"
            }
          />
          <View style={{ marginBottom: 26 }}>
            <Text style={s.termoSobretitulo}>{contrato ? "TERMO DE COMPROMISSO" : "CONDIÇÕES DA PROPOSTA"}</Text>
            <Text style={s.termoTitulo}>{d.titulo}</Text>
            {contrato ? (
              <Text style={s.termoIntro}>
                As partes qualificadas na página 1 firmam o presente termo, que se rege pelas cláusulas a seguir.
              </Text>
            ) : null}
          </View>
          {clausulas.map((sec, i) => (
            <Clausula key={sec.id} numero={i + 1} titulo={sec.title} corpo={sec.body} />
          ))}

          {contrato ? (
            <>
              <View style={s.acordo} wrap={false}>
                <Text style={s.acordoTitulo}>De acordo</Text>
                <Text style={s.acordoTexto}>
                  E, por estarem justas e acordadas, as partes assinam o presente termo em 2 (duas) vias de igual teor
                  e forma.
                </Text>
                {d.cidadeData ? <Text style={s.acordoData}>{`${d.cidadeData}.`}</Text> : null}
              </View>
              <View wrap={false}>
                <View style={s.assinaturas}>
                  <Assinatura
                    rotulo="CONTRATANTE"
                    nome={contrato.contratante.nome}
                    linhas={[comRotulo(contrato.contratante.documento)]}
                  />
                  <Assinatura
                    rotulo="CONTRATADA"
                    nome={contrato.contratado.nome}
                    linhas={[
                      nomeFantasia(contrato.contratado.nome_fantasia, contrato.contratado.nome, d.marca.app_name),
                      comRotulo(contrato.contratado.documento),
                    ]}
                  />
                </View>
                <Text style={s.testemunhas}>TESTEMUNHAS</Text>
                <View style={s.testemunhasLinha}>
                  <Testemunha n={1} />
                  <Testemunha n={2} />
                </View>
              </View>
            </>
          ) : null}
          <Rodape d={d} />
        </Page>
      ) : null}
    </Document>
  );
}
