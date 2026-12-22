// lib/propostas/documento/visuais/minimalista.tsx
//
// Visual "Minimalista" (opção C do mockup de 16/12): fundo branco, cabeçalho
// com o logo à esquerda e os dados da empresa à direita sobre uma linha fina,
// título grande e leve ("Contrato nº 18"), uma faixa com três dados, seções
// numeradas 01, 02… com o número na cor da marca, tabelas só com linhas finas
// e o total com o valor na cor da marca. Ritmo de espaçamento em 4/8 pt.
import {
  Document,
  Image,
  type DocumentProps,
  Page,
  StyleSheet,
  Text,
  View,
} from "@react-pdf/renderer";
import React from "react";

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

const AZUL_PADRAO = "#2E6BD8";
const TINTA = "#1D2433";
const CINZA = "#8A91A1";
const FIO = "#E1E4EA";

/** Seção até este tamanho vai inteira para a próxima página, em vez de deixar o título órfão. */
const CURTA = 900;

const s = StyleSheet.create({
  page: {
    paddingTop: 48,
    paddingBottom: 56,
    paddingHorizontal: 48,
    fontSize: 9.5,
    color: TINTA,
    fontFamily: "Helvetica",
  },
  cabecalho: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    borderBottomWidth: 0.75,
    borderColor: TINTA,
    paddingBottom: 12,
  },
  logo: { width: 96, height: 36, objectFit: "contain", objectPosition: "left" },
  logoFicticia: { width: 96, height: 36, backgroundColor: "#E5E7EB", alignItems: "center", justifyContent: "center" },
  logoFicticiaTexto: { fontFamily: "Helvetica-Bold", fontSize: 8, color: "#6B7280" },
  empresa: { fontFamily: "Helvetica-Bold", fontSize: 10, textAlign: "right" },
  dadoEmpresa: { fontSize: 8, color: CINZA, textAlign: "right", marginTop: 2 },
  titulo: { fontSize: 26, color: TINTA, marginTop: 32 },
  tituloForte: { fontFamily: "Helvetica-Bold" },
  numero: { fontSize: 8.5, color: CINZA, marginTop: 4 },
  meta: {
    flexDirection: "row",
    marginTop: 24,
    marginBottom: 8,
    paddingVertical: 12,
    borderTopWidth: 0.5,
    borderBottomWidth: 0.5,
    borderColor: FIO,
  },
  metaCol: { flex: 1, paddingRight: 12 },
  rotulo: { fontSize: 6.5, color: CINZA, marginBottom: 4, fontFamily: "Helvetica-Bold" },
  metaValor: { fontSize: 9.5 },
  tituloSecao: { flexDirection: "row", alignItems: "baseline", marginTop: 24, marginBottom: 8 },
  numSecao: { fontFamily: "Helvetica-Bold", fontSize: 11, marginRight: 10 },
  textoTitulo: { fontFamily: "Helvetica-Bold", fontSize: 11 },
  corpo: { fontSize: 9.5, lineHeight: 1.6, color: "#3A4256" },
  th: {
    fontSize: 7,
    color: CINZA,
    fontFamily: "Helvetica-Bold",
    paddingVertical: 6,
    paddingRight: 8,
  },
  cab: { flexDirection: "row", borderBottomWidth: 0.75, borderColor: TINTA },
  tr: { flexDirection: "row", alignItems: "center", borderBottomWidth: 0.5, borderColor: FIO },
  td: { fontSize: 9, paddingVertical: 7, paddingRight: 8 },
  num: { textAlign: "right", paddingRight: 0, paddingLeft: 8 },
  total: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "baseline",
    marginTop: 12,
  },
  totalRotulo: { fontSize: 8, color: CINZA, marginRight: 16, fontFamily: "Helvetica-Bold" },
  totalValor: { fontSize: 16, fontFamily: "Helvetica-Bold" },
  nota: { marginTop: 24, fontSize: 9.5, lineHeight: 1.6, color: "#3A4256" },
  validade: { marginTop: 12, fontSize: 9, color: CINZA },
  cidadeData: { textAlign: "right", fontSize: 9.5, marginTop: 48 },
  assinaturas: { flexDirection: "row", marginTop: 56 },
  assinatura: {
    flex: 1,
    marginHorizontal: 16,
    borderTopWidth: 0.75,
    borderColor: TINTA,
    paddingTop: 6,
    alignItems: "center",
  },
  rodape: {
    position: "absolute",
    bottom: 28,
    left: 48,
    right: 48,
    fontSize: 7,
    color: CINZA,
    textAlign: "right",
  },
});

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
  linhas: string[][];
  /** O que vem antes do cabeçalho, dentro da tabela (o título da seção). */
  antes?: React.ReactNode;
}): React.ReactElement {
  const linha = (l: (typeof linhas)[number], i: number, solta = true) => (
    <View key={i} style={s.tr} wrap={solta ? false : undefined}>
      {l.map((cel, j) => (
        <Text key={j} style={[s.td, { flex: colunas[j]!.flex }, colunas[j]!.num ? s.num : {}]}>
          {cel}
        </Text>
      ))}
    </View>
  );
  return (
    <View>
      {antes}
      {/* Cabeçalho e 1ª linha andam juntos; o resto quebra linha a linha. */}
      <View wrap={false}>
        <View style={s.cab}>
          {colunas.map((c) => (
            <Text key={c.titulo} style={[s.th, { flex: c.flex }, c.num ? s.num : {}]}>
              {c.titulo.toUpperCase()}
            </Text>
          ))}
        </View>
        {linhas.slice(0, 1).map((l, i) => linha(l, i, false))}
      </View>
      {linhas.slice(1).map((l, k) => linha(l, k + 1))}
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
      <Text style={[s.numSecao, { color: cor }]}>{String(n).padStart(2, "0")}</Text>
      <Text style={s.textoTitulo}>{texto}</Text>
    </View>
  );
}

function Itens({ d, cor }: { d: DocumentoPdfInput; cor: string }): React.ReactElement {
  return (
    <View>
      {d.itens.length > 0 ? (
        <Tabela
          colunas={[
            { titulo: "Item", flex: 5 },
            { titulo: "Qtd.", flex: 0.8, num: true },
            { titulo: "Unitário", flex: 1.6, num: true },
            { titulo: "Valor", flex: 1.6, num: true },
          ]}
          linhas={d.itens.map((it) => [
            it.descricao,
            String(it.quantidade),
            formatarMoeda(it.precoUnitarioCents, d.moeda),
            formatarMoeda(it.quantidade * it.precoUnitarioCents - it.descontoCents, d.moeda),
          ])}
        />
      ) : null}
      <View style={s.total} wrap={false}>
        <Text style={s.totalRotulo}>TOTAL</Text>
        <Text style={[s.totalValor, { color: cor }]}>{formatarMoeda(d.totalCents, d.moeda)}</Text>
      </View>
    </View>
  );
}

/** "Contrato" + " nº 18", ou "Proposta" + " comercial". */
function partesDoTitulo(d: DocumentoPdfInput): [string, string] {
  if (!ehContrato(d)) return ["Proposta ", "comercial"];
  const t = tituloDoDocumento(d);
  return t === "CONTRATO" ? ["Contrato", ""] : ["Contrato ", `nº ${d.numero}`];
}

export function VisualMinimalista(d: DocumentoPdfInput): React.ReactElement<DocumentProps> {
  const cor = corDeDestaque(d, AZUL_PADRAO);
  const contrato = ehContrato(d);
  const c = contrato ? (d.contrato ?? null) : null;
  const empresa = c?.contratado;
  const [leve, forte] = partesDoTitulo(d);
  const numero = linhaDoNumero(d);
  const parcelas = d.parcelas ?? [];

  const vigencia =
    c && (c.inicio || c.termino)
      ? [dataBR(c.inicio), dataBR(c.termino)].filter(Boolean).join(" a ")
      : "";
  const meta: [string, string][] = contrato
    ? [
        ["CONTRATANTE", c?.contratante.nome || "—"],
        ["DOCUMENTO", c?.contratante.documento || "—"],
        ["VIGÊNCIA", vigencia || "—"],
      ]
    : [
        ["CLIENTE", d.destinatario.nome || "—"],
        ["PROPOSTA", d.titulo || "—"],
        ["VALIDADE", d.validUntil ? dataBR(d.validUntil) : "—"],
      ];
  let n = 0;

  return (
    <Document title={tituloDoDocumento(d)}>
      <Page size="A4" style={s.page}>
        <View style={s.cabecalho}>
          {/* Logo da organização; sem ela, o quadro fictício "SUA LOGO". */}
          {d.marca.logoUrl ? (
            <Image src={d.marca.logoUrl} style={s.logo} />
          ) : (
            <View style={s.logoFicticia}>
              <Text style={s.logoFicticiaTexto}>SUA LOGO</Text>
            </View>
          )}
          <View>
            {d.marca.app_name || empresa?.nome ? (
              <Text style={s.empresa}>{empresa?.nome || d.marca.app_name}</Text>
            ) : null}
            {empresa?.documento ? <Text style={s.dadoEmpresa}>{empresa.documento}</Text> : null}
            {empresa?.telefone ? <Text style={s.dadoEmpresa}>{empresa.telefone}</Text> : null}
          </View>
        </View>

        <Text style={s.titulo}>
          {leve}
          {forte ? <Text style={s.tituloForte}>{forte}</Text> : null}
        </Text>
        {numero && !(contrato && !d.previa) ? <Text style={s.numero}>{numero}</Text> : null}

        <View style={s.meta} wrap={false}>
          {meta.map(([r, v]) => (
            <View key={r} style={s.metaCol}>
              <Text style={s.rotulo}>{r}</Text>
              <Text style={s.metaValor}>{v}</Text>
            </View>
          ))}
        </View>
        {contrato && linhaDoRepresentante(c?.contratante) ? (
          <Text style={s.metaValor}>{linhaDoRepresentante(c?.contratante)}</Text>
        ) : null}

        {/* Serviços e pagamento vêm primeiro; as seções preenchidas depois (modelo do contrato nº 18). */}
        {d.itens.length > 0 ? <TituloDeSecao n={++n} texto="SERVIÇOS" cor={cor} /> : null}
        <Itens d={d} cor={cor} />

        {/* A tabela de parcelas quebra entre páginas, linha a linha; condições e validade andam juntas. */}
        <View>
          {parcelas.length > 0 ? (
            <View>
              <Tabela
                antes={<TituloDeSecao n={++n} texto="DADOS DO PAGAMENTO" cor={cor} />}
                colunas={[
                  { titulo: "Nº", flex: 0.5 },
                  { titulo: "Vencimento", flex: 1.3 },
                  { titulo: "Forma", flex: 1.7 },
                  { titulo: "Observação", flex: 2.5 },
                  { titulo: "Valor", flex: 1.5, num: true },
                ]}
                linhas={parcelas.map((p, i) => [
                  String(i + 1).padStart(2, "0"),
                  dataBR(p.vencimento),
                  rotuloDaForma(p.forma),
                  p.observacao ?? "",
                  formatarMoeda(p.valor_cents, d.moeda),
                ])}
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

        {c ? (
          <View wrap={false}>
            {d.cidadeData ? (
              <Text style={s.cidadeData}>{d.cidadeData}</Text>
            ) : (
              <View style={{ height: 48 }} />
            )}
            <View style={s.assinaturas}>
              {(
                [
                  [c.contratante.nome, "CONTRATANTE"],
                  [c.contratado.nome, "CONTRATADO"],
                ] as const
              ).map(([nome, papel]) => (
                <View key={papel} style={s.assinatura}>
                  <Text style={{ fontFamily: "Helvetica-Bold", fontSize: 9 }}>{nome || " "}</Text>
                  <Text style={{ fontSize: 7, color: CINZA, marginTop: 2 }}>{papel}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <Text
          style={s.rodape}
          fixed
          render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`}
        />
      </Page>
    </Document>
  );
}
