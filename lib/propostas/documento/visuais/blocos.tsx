// lib/propostas/documento/visuais/blocos.tsx
//
// O contrato de entrada de TODOS os visuais e os blocos que eles dividem:
// a tabela "DADOS DO PAGAMENTO", as partes do contrato, as assinaturas e o
// título numerado da cláusula. Cada visual decide a moldura (cabeçalho,
// rodapé, cores); o conteúdo é o mesmo em todos — um só lugar decide o que
// o cliente lê.
import { Image, StyleSheet, Text, View } from "@react-pdf/renderer";
import React from "react";

import {
  FORMAS_DE_PAGAMENTO,
  type DadosDoContrato,
  type Parcela,
  type Parte,
  type TipoDocumento,
  type VisualSlug,
} from "../../estrutura";
import { formatarMoeda } from "../../moeda";
import { linhaDoRepresentante } from "../linha-do-representante";
import type { SecaoRenderizada } from "../renderer";

export interface ItemDoPdf {
  descricao: string;
  quantidade: number;
  precoUnitarioCents: number;
  descontoCents: number;
  imagemUrl?: string | null;
}

export interface DocumentoPdfInput {
  titulo: string;
  numero: number | null;
  ano: number | null;
  versao: number;
  destinatario: { nome: string };
  secoes: SecaoRenderizada[];
  itens: ItemDoPdf[];
  totalCents: number;
  moeda: string;
  validUntil: string | null;
  condicoes: string | null;
  /** SÓ a organização (D6 da spec-mãe) — quem monta é `marcaDaOrganizacaoParaPdf`. */
  marca: { app_name: string | null; accent_hex: string | null; logoUrl: string | null };
  /**
   * PRÉVIA DE TELA ("Ver como o cliente recebe"): o arquivo é o mesmo que o
   * envio faria, mas o número ainda não existe — e o lugar dele diz isso, em vez
   * de ficar em branco (quem lê não pode confundir "sem número" com "faltou
   * alguma coisa no PDF").
   */
  previa?: boolean;
  /**
   * Campos da spec de 15/12. Opcionais de propósito: quem não os passa (as
   * propostas antigas, os testes de antes) recebe o PDF de hoje — proposta,
   * visual `padrao`, sem parcelas, sem contrato.
   */
  tipoDocumento?: TipoDocumento;
  visual?: VisualSlug;
  parcelas?: Parcela[];
  contrato?: DadosDoContrato | null;
  /** "Cidade/UF, 15 de dezembro de 2026" — só o contrato usa. */
  cidadeData?: string | null;
  /** Nome do responsável pelo lead da proposta — o cartão "Vendedor" do visual Noturna. */
  vendedor?: string | null;
}

export type BlocoDoPdf = { tipo: "secao"; secao: SecaoRenderizada } | { tipo: "itens" };

const ID_DA_SECAO_DE_INVESTIMENTO = "investment";
const IDS_DE_INVESTIMENTO = new Set([ID_DA_SECAO_DE_INVESTIMENTO, "investimento"]);

/** A ordem de leitura da §6.2 da spec de 21/09: a tabela de itens mora dentro do investimento. */
export function blocosDoDocumento(secoes: SecaoRenderizada[]): BlocoDoPdf[] {
  const blocos: BlocoDoPdf[] = [];
  let itensColocados = false;
  for (const secao of secoes) {
    blocos.push({ tipo: "secao", secao });
    if (IDS_DE_INVESTIMENTO.has(secao.id) && !itensColocados) {
      blocos.push({ tipo: "itens" });
      itensColocados = true;
    }
  }
  if (!itensColocados) blocos.push({ tipo: "itens" });
  return blocos;
}

// --- utilidades ---

export function ehContrato(d: DocumentoPdfInput): boolean {
  return d.tipoDocumento === "contrato";
}

export function tituloDoDocumento(d: DocumentoPdfInput): string {
  if (!ehContrato(d)) return "PROPOSTA COMERCIAL";
  return d.numero !== null && !d.previa ? `CONTRATO Nº ${d.numero}` : "CONTRATO";
}

/** "Proposta 0012/2026 — v2", "Prévia — sem número" ou null. */
export function linhaDoNumero(d: DocumentoPdfInput): string | null {
  if (d.previa) return "Prévia — sem número";
  if (d.numero === null || d.ano === null) return null;
  const rotulo = ehContrato(d) ? "Contrato" : "Proposta";
  return `${rotulo} ${String(d.numero).padStart(4, "0")}/${d.ano}${d.versao > 1 ? ` — v${d.versao}` : ""}`;
}

/** `YYYY-MM-DD` → `DD/MM/AAAA`; qualquer outra coisa passa como veio. */
export function dataBR(iso: string | null | undefined): string {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

export function rotuloDaForma(forma: string): string {
  return FORMAS_DE_PAGAMENTO.find((f) => f.valor === forma)?.rotulo ?? forma;
}

/** A cor de destaque: a da organização quando é um hex de verdade, senão a do visual. */
export function corDeDestaque(d: DocumentoPdfInput, padrao: string): string {
  const hex = d.marca.accent_hex?.trim() ?? "";
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex) ? hex : padrao;
}

export function tituloDaSecao(d: DocumentoPdfInput, indice: number, titulo: string): string {
  return ehContrato(d) ? `${indice + 1}. ${titulo}` : titulo;
}

// --- blocos ---

const s = StyleSheet.create({
  tabela: { marginTop: 6, borderWidth: 0.5, borderColor: "#999" },
  linha: { flexDirection: "row", borderBottomWidth: 0.5, borderColor: "#bbb" },
  cel: { padding: 4, fontSize: 9 },
  cabecalho: { fontWeight: 700, color: "#fff" },
  partes: { flexDirection: "row", marginTop: 10 },
  parte: { flex: 1, marginRight: 8, fontSize: 9, lineHeight: 1.4 },
  etiqueta: { fontSize: 10, fontWeight: 700, color: "#fff", paddingVertical: 3, paddingHorizontal: 6, marginBottom: 4 },
  assinaturas: { flexDirection: "row", marginTop: 48 },
  assinatura: { flex: 1, marginHorizontal: 12, borderTopWidth: 0.75, borderColor: "#333", paddingTop: 4, alignItems: "center" },
  itemImagem: { width: 28, height: 28, objectFit: "cover", marginRight: 6 },
});

const COLUNAS = [
  { titulo: "Vencimento", flex: 1.1 },
  { titulo: "Valor da parcela", flex: 1.3 },
  { titulo: "Forma de pagamento", flex: 1.5 },
  { titulo: "Observação", flex: 2 },
];

export function TabelaDeParcelas({ d, cor }: { d: DocumentoPdfInput; cor: string }): React.ReactElement | null {
  const parcelas = d.parcelas ?? [];
  if (parcelas.length === 0) return null;
  return (
    <View wrap={false} style={{ marginTop: 14 }}>
      <Text style={{ fontSize: 11, fontWeight: 700, color: cor }}>DADOS DO PAGAMENTO</Text>
      <View style={s.tabela}>
        <View style={[s.linha, { backgroundColor: cor }]}>
          {COLUNAS.map((c) => (
            <Text key={c.titulo} style={[s.cel, s.cabecalho, { flex: c.flex }]}>
              {c.titulo}
            </Text>
          ))}
        </View>
        {parcelas.map((p, i) => (
          <View key={i} style={[s.linha, i % 2 === 1 ? { backgroundColor: "#f4f4f4" } : {}]}>
            <Text style={[s.cel, { flex: COLUNAS[0]!.flex }]}>{dataBR(p.vencimento)}</Text>
            <Text style={[s.cel, { flex: COLUNAS[1]!.flex }]}>{formatarMoeda(p.valor_cents, d.moeda)}</Text>
            <Text style={[s.cel, { flex: COLUNAS[2]!.flex }]}>{rotuloDaForma(p.forma)}</Text>
            <Text style={[s.cel, { flex: COLUNAS[3]!.flex }]}>{p.observacao ?? ""}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function DadosDaParte({ parte, representante = false }: { parte: Parte; representante?: boolean }): React.ReactElement {
  const linhas = [
    parte.nome,
    parte.documento ? `CNPJ/CPF: ${parte.documento}` : "",
    parte.endereco,
    [parte.cidade_uf, parte.cep ? `CEP ${parte.cep}` : ""].filter(Boolean).join(" — "),
    parte.telefone ? `Tel.: ${parte.telefone}` : "",
    parte.email,
    representante ? linhaDoRepresentante(parte) : "",
  ].filter((l) => l.length > 0);
  return (
    <View>
      {linhas.map((l, i) => (
        <Text key={i} style={i === 0 ? { fontWeight: 700 } : {}}>
          {l}
        </Text>
      ))}
    </View>
  );
}

/** CONTRATANTE | CONTRATADO lado a lado, com início e término embaixo. */
export function BlocoDasPartes({
  d,
  cor,
  etiquetaSolida = true,
}: {
  d: DocumentoPdfInput;
  cor: string;
  etiquetaSolida?: boolean;
}): React.ReactElement | null {
  if (!ehContrato(d) || !d.contrato) return null;
  const c = d.contrato;
  const etiqueta = etiquetaSolida
    ? [s.etiqueta, { backgroundColor: cor }]
    : [s.etiqueta, { color: cor, paddingHorizontal: 0, borderBottomWidth: 1, borderColor: cor }];
  return (
    <View wrap={false} style={{ marginTop: 10 }}>
      <View style={s.partes}>
        <View style={s.parte}>
          <Text style={etiqueta}>CONTRATANTE</Text>
          <DadosDaParte parte={c.contratante} representante />
        </View>
        <View style={[s.parte, { marginRight: 0 }]}>
          <Text style={etiqueta}>CONTRATADO</Text>
          <DadosDaParte parte={c.contratado} />
        </View>
      </View>
      {c.inicio || c.termino ? (
        <View style={{ flexDirection: "row", marginTop: 8, fontSize: 9 }}>
          {c.inicio ? <Text style={{ marginRight: 24 }}>Data de início: {dataBR(c.inicio)}</Text> : null}
          {c.termino ? <Text>Data de término: {dataBR(c.termino)}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

/** A cidade e a data e as duas linhas de assinatura, com o nome de cada parte. */
export function Assinaturas({ d }: { d: DocumentoPdfInput }): React.ReactElement | null {
  if (!ehContrato(d) || !d.contrato) return null;
  return (
    <View wrap={false} style={{ marginTop: 24 }}>
      {d.cidadeData ? <Text style={{ textAlign: "right", fontSize: 10 }}>{d.cidadeData}</Text> : null}
      <View style={s.assinaturas}>
        <View style={s.assinatura}>
          <Text style={{ fontWeight: 700, fontSize: 9 }}>{d.contrato.contratante.nome || " "}</Text>
          <Text style={{ fontSize: 8, color: "#555" }}>CONTRATANTE</Text>
        </View>
        <View style={s.assinatura}>
          <Text style={{ fontWeight: 700, fontSize: 9 }}>{d.contrato.contratado.nome || " "}</Text>
          <Text style={{ fontSize: 8, color: "#555" }}>CONTRATADO</Text>
        </View>
      </View>
    </View>
  );
}

/** O logo da organização, ou o nome dela quando não há logo. */
export function MarcaDaOrganizacao({
  d,
  corDoNome,
  tamanho = 12,
}: {
  d: DocumentoPdfInput;
  corDoNome: string;
  tamanho?: number;
}): React.ReactElement | null {
  if (d.marca.logoUrl) return <Image src={d.marca.logoUrl} style={{ width: 110, height: 44, objectFit: "contain" }} />;
  if (d.marca.app_name) return <Text style={{ fontSize: tamanho, fontWeight: 700, color: corDoNome }}>{d.marca.app_name}</Text>;
  return null;
}

export interface TemaDoCorpo {
  cor: string;
  /** Como o visual desenha o título de uma seção (já numerado no contrato). */
  TituloDeSecao: (p: { texto: string }) => React.ReactElement;
  /** Estilo da faixa de total da tabela de itens. */
  total: { fundo: string; texto: string };
  etiquetaSolida?: boolean;
  fonteDoCorpo?: string;
}

export interface ExtrasDoCorpo {
  /** Conteúdo do visual que entra antes das assinaturas (que fecham o documento). */
  antesDasAssinaturas?: React.ReactNode;
}

function TabelaDeItens({ d, tema }: { d: DocumentoPdfInput; tema: TemaDoCorpo }): React.ReactElement {
  return (
    <View style={{ marginTop: 8 }}>
      {d.itens.length > 0 ? (
        <View style={s.tabela}>
          <View style={[s.linha, { backgroundColor: "#eee" }]}>
            <Text style={[s.cel, { flex: 4, fontWeight: 700 }]}>Descrição</Text>
            <Text style={[s.cel, { flex: 1, fontWeight: 700, textAlign: "center" }]}>Qtd.</Text>
            <Text style={[s.cel, { flex: 1.6, fontWeight: 700, textAlign: "right" }]}>Valor</Text>
          </View>
          {d.itens.map((it, i) => (
            <View key={i} style={[s.linha, { alignItems: "center" }]}>
              <View style={[s.cel, { flex: 4, flexDirection: "row", alignItems: "center" }]}>
                {it.imagemUrl ? <Image src={it.imagemUrl} style={s.itemImagem} /> : null}
                <Text>{it.descricao}</Text>
              </View>
              <Text style={[s.cel, { flex: 1, textAlign: "center" }]}>{it.quantidade}</Text>
              <Text style={[s.cel, { flex: 1.6, textAlign: "right" }]}>
                {formatarMoeda(it.quantidade * it.precoUnitarioCents - it.descontoCents, d.moeda)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          backgroundColor: tema.total.fundo,
          paddingVertical: 6,
          paddingHorizontal: 8,
          marginTop: 4,
        }}
      >
        <Text style={{ color: tema.total.texto, fontWeight: 700, fontSize: 11 }}>TOTAL</Text>
        <Text style={{ color: tema.total.texto, fontWeight: 700, fontSize: 11 }}>{formatarMoeda(d.totalCents, d.moeda)}</Text>
      </View>
    </View>
  );
}

/**
 * O conteúdo comum aos 5 visuais novos: partes (contrato), seções (numeradas
 * no contrato) com os itens no lugar do investimento, parcelas, condições,
 * validade e, no contrato, cidade/data e assinaturas.
 */
export function CorpoDoDocumento({
  d,
  tema,
  antesDasAssinaturas,
}: { d: DocumentoPdfInput; tema: TemaDoCorpo } & ExtrasDoCorpo): React.ReactElement {
  const { TituloDeSecao } = tema;
  let indice = 0;
  return (
    <View style={tema.fonteDoCorpo ? { fontFamily: tema.fonteDoCorpo } : {}}>
      {ehContrato(d) ? (
        <BlocoDasPartes d={d} cor={tema.cor} etiquetaSolida={tema.etiquetaSolida ?? true} />
      ) : (
        <Text style={{ fontSize: 10 }}>Para: {d.destinatario.nome}</Text>
      )}
      {blocosDoDocumento(d.secoes).map((bloco, i) => {
        if (bloco.tipo === "itens") return <TabelaDeItens key={`itens-${i}`} d={d} tema={tema} />;
        const texto = tituloDaSecao(d, indice++, bloco.secao.title);
        return (
          <View key={bloco.secao.id} wrap>
            <TituloDeSecao texto={texto} />
            <Text style={{ fontSize: 10, lineHeight: 1.45 }}>{bloco.secao.body}</Text>
          </View>
        );
      })}
      <TabelaDeParcelas d={d} cor={tema.cor} />
      {d.condicoes ? <Text style={{ marginTop: 10, fontSize: 10, lineHeight: 1.4 }}>{d.condicoes}</Text> : null}
      {d.validUntil && !ehContrato(d) ? <Text style={{ marginTop: 8, fontSize: 10 }}>Válida até {dataBR(d.validUntil)}</Text> : null}
      {antesDasAssinaturas}
      <Assinaturas d={d} />
    </View>
  );
}
