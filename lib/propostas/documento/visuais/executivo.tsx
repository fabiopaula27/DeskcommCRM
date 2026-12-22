// lib/propostas/documento/visuais/executivo.tsx
//
// Visual "Executivo" (opção A do mockup de 16/12): faixa superior azul-escura
// com a marca e o título, linha fina na cor da marca, as partes em quadros,
// seções com o número numa etiqueta, tabelas de cabeçalho escuro e listradas,
// total numa caixa escura à direita, assinaturas e rodapé "Página X de Y".
// Ritmo de espaçamento em múltiplos de 4/8 pt.
import {
  Document,
  type DocumentProps,
  Image,
  Page,
  StyleSheet,
  Text,
  View,
} from "@react-pdf/renderer";
import React from "react";

import type { Parte } from "../../estrutura";
import { formatarMoeda } from "../../moeda";
import { linhaDoRepresentante } from "../linha-do-representante";
import {
  corDeDestaque,
  dataBR,
  ehContrato,
  linhaDoNumero,
  rotuloDaForma,
  tituloDoDocumento,
  type DocumentoPdfInput,
} from "./blocos";

const AZUL = "#1F2A44";
const AZUL_PADRAO = "#2E6BD8";
const CINZA = "#6B7385";
const BORDA = "#DFE3EA";
const LISTRA = "#F3F5F9";
const TEXTO = "#1D2433";
const MARGEM = 40;
const TOPO = 36;

/** Seção até este tamanho vai inteira para a próxima página, em vez de deixar o título órfão. */
const CURTA = 900;

const s = StyleSheet.create({
  page: {
    paddingTop: TOPO,
    paddingBottom: 64,
    paddingHorizontal: MARGEM,
    fontSize: 9.5,
    color: TEXTO,
    fontFamily: "Helvetica",
  },
  faixa: {
    marginTop: -TOPO,
    marginHorizontal: -MARGEM,
    backgroundColor: AZUL,
    paddingVertical: 24,
    paddingHorizontal: MARGEM,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  marca: { flexDirection: "row", alignItems: "center", maxWidth: "55%" },
  logoFundo: { marginRight: 10 },
  logo: { width: 72, height: 32, objectFit: "contain" },
  logoFicticia: { width: 80, height: 40, backgroundColor: "#E5E7EB", alignItems: "center", justifyContent: "center" },
  logoFicticiaTexto: { fontFamily: "Helvetica-Bold", fontSize: 8, color: "#6B7280" },
  empresa: { color: "#FFFFFF", fontSize: 13, fontFamily: "Helvetica-Bold" },
  titulo: {
    color: "#FFFFFF",
    fontSize: 15,
    fontFamily: "Helvetica-Bold",
    textAlign: "right",
    marginBottom: 4,
  },
  subtitulo: { color: "#C9D0DE", fontSize: 8.5, textAlign: "right", marginTop: 2 },
  acento: { height: 3, marginHorizontal: -MARGEM, marginBottom: 24 },
  quadros: { flexDirection: "row", marginBottom: 8 },
  quadro: { flex: 1, borderWidth: 1, borderColor: BORDA, borderRadius: 3, padding: 10 },
  rotulo: { fontSize: 7, color: CINZA, marginBottom: 4, fontFamily: "Helvetica-Bold" },
  forte: { fontFamily: "Helvetica-Bold", fontSize: 10, marginBottom: 2 },
  linhaQuadro: { fontSize: 8.5, color: "#3A4256", lineHeight: 1.45 },
  vigencia: { flexDirection: "row", fontSize: 8.5, color: CINZA, marginTop: 4 },
  tituloSecao: { flexDirection: "row", alignItems: "center", marginTop: 20, marginBottom: 8 },
  etiqueta: {
    color: "#FFFFFF",
    fontSize: 8,
    lineHeight: 1,
    fontFamily: "Helvetica-Bold",
    borderRadius: 2,
    paddingVertical: 2,
    paddingHorizontal: 6,
    marginRight: 8,
  },
  textoTitulo: { fontSize: 11.5, fontFamily: "Helvetica-Bold", color: AZUL },
  corpo: { fontSize: 9.5, lineHeight: 1.55 },
  tabela: { marginTop: 4 },
  cab: { flexDirection: "row", backgroundColor: AZUL },
  th: {
    color: "#FFFFFF",
    fontFamily: "Helvetica-Bold",
    fontSize: 8,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  tr: { flexDirection: "row", alignItems: "center" },
  td: { fontSize: 9, paddingVertical: 6, paddingHorizontal: 8 },
  num: { textAlign: "right" },
  total: {
    marginTop: 8,
    marginLeft: "auto",
    width: "50%",
    backgroundColor: AZUL,
    borderRadius: 3,
    paddingVertical: 8,
    paddingHorizontal: 12,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  totalTexto: { color: "#FFFFFF", fontFamily: "Helvetica-Bold", fontSize: 11 },
  nota: { marginTop: 16, fontSize: 9.5, lineHeight: 1.55 },
  validade: { marginTop: 12, fontSize: 9.5, fontFamily: "Helvetica-Bold", color: AZUL },
  cidadeData: { textAlign: "right", fontSize: 9.5, marginTop: 40 },
  assinaturas: { flexDirection: "row", marginTop: 56 },
  assinatura: {
    flex: 1,
    marginHorizontal: 16,
    borderTopWidth: 0.75,
    borderColor: TEXTO,
    paddingTop: 6,
    alignItems: "center",
  },
  rodape: {
    position: "absolute",
    bottom: 40,
    left: MARGEM,
    right: MARGEM,
    borderTopWidth: 1,
    borderColor: BORDA,
  },
  rodapeTexto: { position: "absolute", bottom: 26, fontSize: 7.5, color: CINZA },
});

function hoje(): string {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

function linhasDaParte(p: Parte): string[] {
  return [
    p.documento ? `CNPJ/CPF ${p.documento}` : "",
    p.endereco,
    [p.cidade_uf, p.cep ? `CEP ${p.cep}` : ""].filter(Boolean).join(" · "),
    [p.telefone, p.email].filter(Boolean).join(" · "),
  ].filter((l) => l.length > 0);
}

function Quadro({
  rotulo,
  nome,
  linhas,
  direita,
}: {
  rotulo: string;
  nome: string;
  linhas: string[];
  direita?: boolean;
}): React.ReactElement {
  return (
    <View style={[s.quadro, direita ? { marginLeft: 8 } : {}]}>
      <Text style={s.rotulo}>{rotulo}</Text>
      <Text style={s.forte}>{nome || " "}</Text>
      {linhas.map((l, i) => (
        <Text key={i} style={s.linhaQuadro}>
          {l}
        </Text>
      ))}
    </View>
  );
}

function Partes({ d }: { d: DocumentoPdfInput }): React.ReactElement {
  if (ehContrato(d) && d.contrato) {
    const c = d.contrato;
    return (
      <View wrap={false}>
        <View style={s.quadros}>
          <Quadro
            rotulo="CONTRATANTE"
            nome={c.contratante.nome}
            linhas={[...linhasDaParte(c.contratante), linhaDoRepresentante(c.contratante)].filter(Boolean)}
          />
          <Quadro
            rotulo="CONTRATADO"
            nome={c.contratado.nome}
            linhas={linhasDaParte(c.contratado)}
            direita
          />
        </View>
        {c.inicio || c.termino ? (
          <View style={s.vigencia}>
            {c.inicio ? <Text style={{ marginRight: 24 }}>Início: {dataBR(c.inicio)}</Text> : null}
            {c.termino ? <Text>Término: {dataBR(c.termino)}</Text> : null}
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <View style={s.quadros} wrap={false}>
      <Quadro rotulo="CLIENTE" nome={d.destinatario.nome} linhas={[]} />
      <Quadro rotulo="EMPRESA" nome={d.marca.app_name ?? ""} linhas={[]} direita />
    </View>
  );
}

function TituloDeSecao({
  n,
  texto,
  cor,
}: {
  n: number;
  texto: string;
  cor: string;
}): React.ReactElement {
  return (
    <View style={s.tituloSecao} minPresenceAhead={112}>
      <Text style={[s.etiqueta, { backgroundColor: cor }]}>{n}</Text>
      <Text style={s.textoTitulo}>{texto}</Text>
    </View>
  );
}

interface Coluna {
  titulo: string;
  flex: number;
  num?: boolean;
}

function Tabela({
  colunas,
  linhas,
  antes,
}: {
  colunas: Coluna[];
  linhas: React.ReactNode[][];
  /** O que vem antes do cabeçalho, dentro da tabela (o título da seção). */
  antes?: React.ReactNode;
}): React.ReactElement {
  const linha = (l: (typeof linhas)[number], i: number, solta = true) => (
    <View
      key={i}
      style={[s.tr, i % 2 === 1 ? { backgroundColor: LISTRA } : {}]}
      wrap={solta ? false : undefined}
    >
      {l.map((cel, j) => (
        <View key={j} style={[s.td, { flex: colunas[j]!.flex }]}>
          {typeof cel === "string" ? <Text style={colunas[j]!.num ? s.num : {}}>{cel}</Text> : cel}
        </View>
      ))}
    </View>
  );
  return (
    <View style={s.tabela}>
      {antes}
      {/* Cabeçalho e 1ª linha andam juntos; o resto quebra linha a linha. */}
      <View wrap={false}>
        <View style={s.cab}>
          {colunas.map((c) => (
            <Text key={c.titulo} style={[s.th, { flex: c.flex }, c.num ? s.num : {}]}>
              {c.titulo}
            </Text>
          ))}
        </View>
        {linhas.slice(0, 1).map((l, i) => linha(l, i, false))}
      </View>
      {linhas.slice(1).map((l, k) => linha(l, k + 1))}
    </View>
  );
}

function Itens({ d }: { d: DocumentoPdfInput }): React.ReactElement {
  const colunas: Coluna[] = [
    { titulo: "Item", flex: 5 },
    { titulo: "Qtd.", flex: 0.8, num: true },
    { titulo: "Unitário", flex: 1.6, num: true },
    { titulo: "Valor", flex: 1.6, num: true },
  ];
  const linhas = d.itens.map((it) => [
    <View key="d" style={{ flexDirection: "row", alignItems: "center" }}>
      {it.imagemUrl ? (
        <Image
          src={it.imagemUrl}
          style={{ width: 24, height: 24, objectFit: "cover", marginRight: 8 }}
        />
      ) : null}
      <Text>{it.descricao}</Text>
    </View>,
    String(it.quantidade),
    formatarMoeda(it.precoUnitarioCents, d.moeda),
    formatarMoeda(it.quantidade * it.precoUnitarioCents - it.descontoCents, d.moeda),
  ]);
  return (
    <View>
      {d.itens.length > 0 ? <Tabela colunas={colunas} linhas={linhas} /> : null}
      <View style={s.total} wrap={false}>
        <Text style={s.totalTexto}>Total</Text>
        <Text style={s.totalTexto}>{formatarMoeda(d.totalCents, d.moeda)}</Text>
      </View>
    </View>
  );
}

function Parcelas({
  d,
  titulo,
}: {
  d: DocumentoPdfInput;
  titulo: React.ReactNode;
}): React.ReactElement {
  const colunas: Coluna[] = [
    { titulo: "Nº", flex: 0.5 },
    { titulo: "Vencimento", flex: 1.3 },
    { titulo: "Forma", flex: 1.7 },
    { titulo: "Observação", flex: 2.5 },
    { titulo: "Valor", flex: 1.5, num: true },
  ];
  const parcelas = d.parcelas ?? [];
  const linhas = parcelas.map((p, i) => [
    String(i + 1),
    dataBR(p.vencimento),
    rotuloDaForma(p.forma),
    p.observacao ?? "",
    formatarMoeda(p.valor_cents, d.moeda),
  ]);
  return <Tabela colunas={colunas} linhas={linhas} antes={titulo} />;
}

export function VisualExecutivo(d: DocumentoPdfInput): React.ReactElement<DocumentProps> {
  const cor = corDeDestaque(d, AZUL_PADRAO);
  const contrato = ehContrato(d);
  const numero = linhaDoNumero(d);
  const parcelas = d.parcelas ?? [];
  const contato =
    contrato && d.contrato
      ? [d.contrato.contratado.telefone, d.contrato.contratado.email].filter(Boolean).join(" · ")
      : "";
  let n = 0;

  return (
    <Document title={tituloDoDocumento(d)}>
      <Page size="A4" style={s.page}>
        <View style={s.faixa}>
          <View style={s.marca}>
            {/* Logo da organização; sem ela, o quadro fictício "SUA LOGO". */}
            {d.marca.logoUrl ? (
              <View style={s.logoFundo}>
                <Image src={d.marca.logoUrl} style={s.logo} />
              </View>
            ) : (
              <View style={[s.logoFundo, s.logoFicticia]}>
                <Text style={s.logoFicticiaTexto}>SUA LOGO</Text>
              </View>
            )}
            {d.marca.app_name ? <Text style={s.empresa}>{d.marca.app_name}</Text> : null}
          </View>
          <View>
            <Text style={s.titulo}>{tituloDoDocumento(d)}</Text>
            {!contrato && d.titulo ? <Text style={s.subtitulo}>{d.titulo}</Text> : null}
            {!contrato && numero ? <Text style={s.subtitulo}>{numero}</Text> : null}
            {contrato && d.previa ? <Text style={s.subtitulo}>{numero}</Text> : null}
            <Text style={s.subtitulo}>Emitido em {hoje()}</Text>
          </View>
        </View>
        <View style={[s.acento, { backgroundColor: cor }]} />

        <Partes d={d} />

        {/* Serviços e pagamento vêm primeiro; as seções preenchidas depois (modelo do contrato nº 18). */}
        {d.itens.length > 0 ? <TituloDeSecao n={++n} texto="SERVIÇOS" cor={cor} /> : null}
        <Itens d={d} />

        {/* A tabela de parcelas quebra entre páginas, linha a linha; condições e validade andam juntas. */}
        <View>
          {parcelas.length > 0 ? (
            <View>
              <Parcelas
                d={d}
                titulo={<TituloDeSecao n={++n} texto="DADOS DO PAGAMENTO" cor={cor} />}
              />
            </View>
          ) : null}

          <View wrap={false}>
            {d.condicoes ? <Text style={s.nota}>{d.condicoes}</Text> : null}
            {d.validUntil && !contrato ? (
              <Text style={s.validade}>Válida até {dataBR(d.validUntil)}</Text>
            ) : null}
          </View>
        </View>

        {d.secoes.map((secao) => (
          <View key={secao.id} wrap={secao.body.length > CURTA}>
            <TituloDeSecao n={++n} texto={secao.title} cor={cor} />
            <Text style={s.corpo}>{secao.body}</Text>
          </View>
        ))}

        {contrato && d.contrato ? (
          <View wrap={false}>
            {d.cidadeData ? (
              <Text style={s.cidadeData}>{d.cidadeData}</Text>
            ) : (
              <View style={{ height: 40 }} />
            )}
            <View style={s.assinaturas}>
              <View style={s.assinatura}>
                <Text style={{ fontFamily: "Helvetica-Bold", fontSize: 9 }}>
                  {d.contrato.contratante.nome || " "}
                </Text>
                <Text style={{ fontSize: 7.5, color: CINZA, marginTop: 2 }}>CONTRATANTE</Text>
              </View>
              <View style={s.assinatura}>
                <Text style={{ fontFamily: "Helvetica-Bold", fontSize: 9 }}>
                  {d.contrato.contratado.nome || " "}
                </Text>
                <Text style={{ fontSize: 7.5, color: CINZA, marginTop: 2 }}>CONTRATADO</Text>
              </View>
            </View>
          </View>
        ) : null}

        <View style={s.rodape} fixed />
        <Text style={[s.rodapeTexto, { left: MARGEM }]} fixed>
          {contato || d.marca.app_name || " "}
        </Text>
        <Text
          style={[s.rodapeTexto, { left: MARGEM, right: MARGEM, textAlign: "right" }]}
          fixed
          render={({ pageNumber, totalPages }) => `Página ${pageNumber} de ${totalPages}`}
        />
      </Page>
    </Document>
  );
}
