/**
 * O PDF do Relatório de atendimento, gerado no servidor (`@react-pdf/renderer`),
 * no mesmo modelo "Executivo" do PDF de Relatórios: reaproveita cores, estilos e
 * gráficos de `lib/relatorios`. Só as abas pedidas; sugestões vêm das já guardadas
 * (nunca chama IA).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { Document, Image, Page, Polygon, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import React from "react";

import { tabelaInexistente } from "@/lib/avaliacao-atendimento/consulta";
import { logger } from "@/lib/logger";
import { Aviso, COR, Tabela, Titulo, duracao, logoValida, n, partesNoFuso, s, textoDoPeriodo } from "@/lib/relatorios/pdf";
import { Linha, Rosca, Seta } from "@/lib/relatorios/pdf-graficos";
import { diaNoFuso } from "@/lib/relatorios/periodo";

import { ABAS_DO_PDF_ATENDIMENTO, ROTULO_DA_ABA_ATENDIMENTO, type AbaDoPdfAtendimento } from "./abas-do-pdf";
import { estrelasDaNota } from "./chat";
import { comNomesDosAtendentes, consultarBloco, periodoAnterior } from "./consulta";
import { filtrosGravaveis } from "./filtros-gravaveis";
import type { ContextoV2 } from "./rota";
import { itemSugestaoSchema, type ItemSugestao } from "./sugestoes";

export type Avaliacao = { nota_media: number | null; estrelas: number | null; avaliadas: number };

export type VisaoGeralPdf = {
  conversas_unicas: number;
  recebidas: number;
  concluidas: number;
  pendentes_agora: number;
  taxa_conclusao: number | null;
  transferencias: number;
  taxa_transferencia: number | null;
  primeira_resposta_media_s: number | null;
  primeira_resposta_mediana_s: number | null;
  por_dia: { dia: string; recebidas: number; concluidas: number }[];
  por_canal: { canal: string; recebidas: number }[];
  por_hora?: { hora: number; recebidas: number }[];
  respostas_celular?: number;
  avaliacao?: Avaliacao;
};

export type LinhaAtendentePdf = {
  user_id: string | null;
  origem?: "equipe" | "celular";
  estrelas?: number | null;
  nome: string | null;
  recebidos: number;
  assumidos: number;
  participacoes: number;
  concluidos: number;
  pendentes: number;
  transferencias_feitas: number;
  transferencias_recebidas: number;
  mensagens_humanas: number;
  primeira_resposta_media_s: number | null;
  primeira_resposta_mediana_s: number | null;
  nota_media_avaliacao: number | null;
};

export type LinhaCanalPdf = {
  canal: string;
  conversas_unicas: number;
  recebidas: number;
  concluidas: number;
  pendentes_agora: number;
  primeira_resposta_media_s: number | null;
  primeira_resposta_mediana_s: number | null;
};

export type DadosDoPdfAtendimento = {
  abas: AbaDoPdfAtendimento[];
  periodo: { de: string; ate: string };
  filtrosTexto: string;
  visaoGeral: VisaoGeralPdf | null;
  anterior: VisaoGeralPdf | null;
  atendentes: LinhaAtendentePdf[];
  canais: LinhaCanalPdf[];
  estrelas: Avaliacao | null;
  /** `null` = nenhuma sugestão guardada para este período. */
  sugestoes: ItemSugestao[] | null;
};

type Opcoes = { empresa: string; logo: string | null; geradoEm: Date; tz: string };

const ROTULO_DO_CANAL: Record<string, string> = {
  whatsapp: "WhatsApp",
  whatsapp_oficial: "WhatsApp API oficial",
  instagram: "Instagram",
  facebook: "Messenger",
};
const rotuloDoCanal = (c: string) => ROTULO_DO_CANAL[c] ?? c;
const pctFracao = (v: number | null) =>
  v === null ? "—" : `${(v * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const tempo = (v: number | null) => duracao(v);
const ROTULO_DA_PRIORIDADE: Record<ItemSugestao["prioridade"], string> = { alta: "Prioridade alta", media: "Prioridade média", baixa: "Prioridade baixa" };

type Variacao = { texto: string; cor: string; seta: "sobe" | "desce" | null };

/** Variação vs período anterior; taxas em pontos percentuais. `menorEMelhor` inverte a cor. */
function variacaoDoKpi(atual: number | null, anterior: number | null | undefined, menorEMelhor: boolean, pontos: boolean): Variacao {
  const neutro = (texto: string): Variacao => ({ texto, cor: COR.suave, seta: null });
  if (atual === null || anterior === null || anterior === undefined) return neutro("sem base");
  if (!pontos && anterior === 0) return neutro("sem base");
  if (atual === anterior) return neutro("igual ao período anterior");
  const sobe = atual > anterior;
  const texto = pontos
    ? `${Math.abs(Math.round((atual - anterior) * 1000) / 10).toLocaleString("pt-BR")} p.p. vs período anterior`
    : `${Math.round((Math.abs(atual - anterior) / anterior) * 100)}% vs período anterior`;
  const bom = menorEMelhor ? !sobe : sobe;
  return { texto, cor: bom ? COR.ok : "#dc2626", seta: sobe ? "sobe" : "desce" };
}

function CartaoKpi({ rotulo, valor, v }: { rotulo: string; valor: string; v: Variacao | null }) {
  return (
    <View style={[s.cartao, { minWidth: 118, flexGrow: 0, flexBasis: "23%" }]} wrap={false}>
      <Text style={s.numRotulo}>{rotulo}</Text>
      <Text style={s.cartaoValor}>{valor}</Text>
      {v ? (
        <View style={s.variacao}>
          {v.seta ? <Seta sobe={v.seta === "sobe"} cor={v.cor} /> : null}
          <Text style={{ color: v.cor }}>{v.texto}</Text>
        </View>
      ) : null}
    </View>
  );
}

const PONTOS_DA_ESTRELA = "5,0 6.5,3.5 10,3.8 7.3,6.2 8.1,9.7 5,7.9 1.9,9.7 2.7,6.2 0,3.8 3.5,3.5";

/** A Helvetica do PDF não tem ★: desenhamos. Meia estrela arredonda para a inteira mais próxima. */
function Estrelas({ valor }: { valor: number }) {
  const cheias = Math.round(valor);
  return (
    <View style={{ flexDirection: "row", gap: 2 }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <Svg key={i} width={11} height={11} viewBox="0 0 10 10">
          <Polygon points={PONTOS_DA_ESTRELA} fill={i < cheias ? "#f59e0b" : COR.linha} />
        </Svg>
      ))}
    </View>
  );
}

function Qualidade({ atual, anterior }: { atual: Avaliacao | null; anterior: Avaliacao | null | undefined }) {
  const estrelas = atual?.estrelas ?? estrelasDaNota(atual?.nota_media ?? null);
  const avaliadas = atual?.avaliadas ?? 0;
  return (
    <View style={[s.cartao, { marginTop: 8, flex: 0 }]} wrap={false}>
      <Text style={s.numRotulo}>Qualidade do atendimento</Text>
      {avaliadas > 0 && estrelas !== null ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 }}>
          <Text style={{ fontSize: 15, fontFamily: "Helvetica-Bold" }}>{estrelas.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</Text>
          <Estrelas valor={estrelas} />
          <Text style={s.nada}>{`${n(avaliadas)} ${avaliadas === 1 ? "conversa avaliada" : "conversas avaliadas"}`}</Text>
          {anterior && anterior.avaliadas > 0 && anterior.estrelas !== null ? (
            <Text style={s.nada}>{`· período anterior: ${anterior.estrelas.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`}</Text>
          ) : null}
        </View>
      ) : (
        <Text style={[s.nada, { marginTop: 3 }]}>Ainda sem avaliações neste período</Text>
      )}
    </View>
  );
}

function VisaoGeral({ d }: { d: DadosDoPdfAtendimento }) {
  const a = d.visaoGeral;
  if (!a) return <Aviso>Sem dados</Aviso>;
  const p = d.anterior;
  const kpis: { rotulo: string; valor: string; v: Variacao | null }[] = [
    { rotulo: "Conversas únicas", valor: n(a.conversas_unicas), v: variacaoDoKpi(a.conversas_unicas, p?.conversas_unicas, false, false) },
    { rotulo: "Recebidas", valor: n(a.recebidas), v: variacaoDoKpi(a.recebidas, p?.recebidas, false, false) },
    { rotulo: "Concluídas", valor: n(a.concluidas), v: variacaoDoKpi(a.concluidas, p?.concluidas, false, false) },
    { rotulo: "Pendentes agora", valor: n(a.pendentes_agora), v: null },
    { rotulo: "1ª resposta humana (média)", valor: tempo(a.primeira_resposta_media_s), v: variacaoDoKpi(a.primeira_resposta_media_s, p?.primeira_resposta_media_s, true, false) },
    { rotulo: "1ª resposta humana (mediana)", valor: tempo(a.primeira_resposta_mediana_s), v: variacaoDoKpi(a.primeira_resposta_mediana_s, p?.primeira_resposta_mediana_s, true, false) },
    { rotulo: "Taxa de conclusão", valor: pctFracao(a.taxa_conclusao), v: variacaoDoKpi(a.taxa_conclusao, p?.taxa_conclusao, false, true) },
    { rotulo: "Taxa de transferência", valor: pctFracao(a.taxa_transferencia), v: variacaoDoKpi(a.taxa_transferencia, p?.taxa_transferencia, true, true) },
  ];
  return (
    <View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {kpis.map((k) => (
          <CartaoKpi key={k.rotulo} {...k} />
        ))}
      </View>
      <Qualidade atual={d.estrelas ?? a.avaliacao ?? null} anterior={p?.avaliacao} />
      <Text style={{ marginTop: 10, fontFamily: "Helvetica-Bold" }}>Por dia (recebidas)</Text>
      <Linha serie={a.por_dia.map((x) => ({ dia: x.dia, total: x.recebidas }))} cor={COR.destaque} />
      <Text style={{ marginTop: 10, fontFamily: "Helvetica-Bold" }}>Por canal</Text>
      <Rosca fatias={a.por_canal.map((c) => ({ rotulo: rotuloDoCanal(c.canal), total: c.recebidas }))} />
    </View>
  );
}

const ehCelular = (l: LinhaAtendentePdf) => l.origem === "celular" || l.user_id === null;

export const rotuloDoAtendente = (l: LinhaAtendentePdf) => (ehCelular(l) ? "Celular (sem atendente)" : (l.nome ?? "Pessoa sem nome"));

/** Equipe primeiro (mais concluídos antes); a linha do celular sempre por último. */
export function ordenarAtendentes(linhas: LinhaAtendentePdf[]): LinhaAtendentePdf[] {
  return [...linhas].sort((x, y) => {
    const cx = ehCelular(x);
    const cy = ehCelular(y);
    if (cx !== cy) return cx ? 1 : -1;
    return y.concluidos - x.concluidos;
  });
}

function Atendentes({ d }: { d: DadosDoPdfAtendimento }) {
  if (d.atendentes.length === 0) return <Aviso>Ninguém atendeu no período escolhido.</Aviso>;
  const nota = (l: LinhaAtendentePdf) => (typeof l.estrelas === "number" ? l.estrelas.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "—");
  return (
    <View style={{ fontSize: 7 }}>
      <Tabela
        colunas={[
          { titulo: "Nome", largura: 19 },
          { titulo: "Receb.", largura: 6.5 },
          { titulo: "Assum.", largura: 6.5 },
          { titulo: "Partic.", largura: 6.5 },
          { titulo: "Concl.", largura: 6.5 },
          { titulo: "Pend.", largura: 6 },
          { titulo: "Transf.", largura: 6.5 },
          { titulo: "Rec. transf.", largura: 7 },
          { titulo: "Msgs", largura: 6 },
          { titulo: "1ª resp. média", largura: 8 },
          { titulo: "1ª resp. mediana", largura: 8.5 },
          { titulo: "Avaliação", largura: 8.5 },
        ]}
        linhas={ordenarAtendentes(d.atendentes).map((l) => [
          rotuloDoAtendente(l),
          n(l.recebidos),
          n(l.assumidos),
          n(l.participacoes),
          n(l.concluidos),
          n(l.pendentes),
          n(l.transferencias_feitas),
          n(l.transferencias_recebidas),
          n(l.mensagens_humanas),
          tempo(l.primeira_resposta_media_s),
          tempo(l.primeira_resposta_mediana_s),
          nota(l),
        ])}
      />
    </View>
  );
}

function Canais({ d }: { d: DadosDoPdfAtendimento }) {
  if (d.canais.length === 0) return <Aviso>Nenhum atendimento no período escolhido.</Aviso>;
  return (
    <View style={{ fontSize: 8 }}>
      <Tabela
        colunas={[
          { titulo: "Canal", largura: 22 },
          { titulo: "Conversas únicas", largura: 14 },
          { titulo: "Recebidas", largura: 12 },
          { titulo: "Concluídas", largura: 12 },
          { titulo: "Pendentes agora", largura: 12 },
          { titulo: "1ª resposta (média)", largura: 14 },
          { titulo: "1ª resposta (mediana)", largura: 14 },
        ]}
        linhas={d.canais.map((c) => [
          rotuloDoCanal(c.canal),
          n(c.conversas_unicas),
          n(c.recebidas),
          n(c.concluidas),
          n(c.pendentes_agora),
          tempo(c.primeira_resposta_media_s),
          tempo(c.primeira_resposta_mediana_s),
        ])}
      />
    </View>
  );
}

function Sugestoes({ d }: { d: DadosDoPdfAtendimento }) {
  if (!d.sugestoes || d.sugestoes.length === 0) return <Aviso>Ainda não geradas para este período</Aviso>;
  return (
    <View>
      {d.sugestoes.map((x, i) => (
        <View key={i} style={[s.cartao, { flex: 0, marginBottom: 8 }]} wrap={false}>
          <Text style={{ fontSize: 7, color: x.prioridade === "alta" ? "#dc2626" : COR.suave }}>{ROTULO_DA_PRIORIDADE[x.prioridade]}</Text>
          <Text style={{ fontSize: 10, fontFamily: "Helvetica-Bold", marginTop: 2 }}>{x.titulo}</Text>
          <Text style={{ marginTop: 3 }}>{`Problema: ${x.problema}`}</Text>
          <Text style={{ marginTop: 2, color: COR.suave }}>{`Evidência: ${x.prova}`}</Text>
          <Text style={{ marginTop: 2 }}>{`Ação: ${x.acao}`}</Text>
        </View>
      ))}
    </View>
  );
}

function Secao({ aba, d }: { aba: AbaDoPdfAtendimento; d: DadosDoPdfAtendimento }) {
  return (
    <View style={s.secao}>
      <View minPresenceAhead={60}>
        <Titulo>{ROTULO_DA_ABA_ATENDIMENTO[aba]}</Titulo>
      </View>
      {aba === "visao_geral" ? <VisaoGeral d={d} /> : aba === "atendentes" ? <Atendentes d={d} /> : aba === "canais" ? <Canais d={d} /> : <Sugestoes d={d} />}
    </View>
  );
}

function Relatorio({ d, o }: { d: DadosDoPdfAtendimento; o: Opcoes }) {
  const logo = logoValida(o.logo);
  const g = partesNoFuso(o.geradoEm, o.tz);
  return (
    <Document title={`Relatório de atendimento ${o.empresa}`}>
      <Page size="A4" style={s.pagina}>
        <View style={s.topo}>
          {logo ? <Image src={logo} style={s.logo} /> : <Text style={s.marcaTexto}>{o.empresa}</Text>}
          <Text style={s.titulo}>{`Relatório de atendimento · ${o.empresa}`}</Text>
          <Text style={s.sub}>{`Período analisado: ${textoDoPeriodo(d.periodo)}`}</Text>
          <Text style={s.gerado}>{`${d.filtrosTexto} · Gerado em ${g.data} às ${g.hora}`}</Text>
        </View>
        <View style={s.corpo}>
          {ABAS_DO_PDF_ATENDIMENTO.filter((a) => d.abas.includes(a)).map((a) => (
            <Secao key={a} aba={a} d={d} />
          ))}
        </View>
        <Text
          style={s.rodape}
          render={({ pageNumber, totalPages }) => `${o.empresa} · Relatório gerado automaticamente pelo sistema · Gerado em ${g.data} · página ${pageNumber} de ${totalPages}`}
          fixed
        />
      </Page>
    </Document>
  );
}

export async function gerarPdfDoAtendimento(dados: DadosDoPdfAtendimento, opcoes: Opcoes): Promise<Buffer> {
  return renderToBuffer(<Relatorio d={dados} o={opcoes} /> as Parameters<typeof renderToBuffer>[0]);
}

/** "WhatsApp API oficial · Atendente específico · …" — vazio vira "Todos os canais e atendentes". */
function textoDosFiltros(ctx: ContextoV2): string {
  const f = ctx.filtros;
  const partes: string[] = [];
  if (f.canal) partes.push(`Canal: ${rotuloDoCanal(f.canal)}`);
  if (f.user_id) partes.push("Atendente filtrado");
  if (f.setor_id) partes.push("Fila filtrada");
  return partes.length ? partes.join(" · ") : "Todos os canais e atendentes";
}

export async function ultimasSugestoes(ctx: ContextoV2): Promise<ItemSugestao[] | null> {
  const { data, error } = await ctx.admin
    .from("service_report_suggestions")
    .select("itens")
    .eq("organization_id", ctx.orgId)
    .eq("periodo_from", new Date(ctx.filtros.from).toISOString())
    .eq("periodo_to", new Date(ctx.filtros.to).toISOString())
    .eq("filtros", JSON.stringify(filtrosGravaveis(ctx.filtros)))
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) {
    // Sugestões são opcionais: falha de leitura não derruba o PDF inteiro.
    if (!tabelaInexistente(error)) {
      logger.warn("relatorio_atendimento.pdf_sugestoes_falhou", { organization_id: ctx.orgId, code: error.code });
    }
    return null;
  }
  const itens = (data as { itens: unknown }[] | null)?.[0]?.itens;
  if (!Array.isArray(itens)) return null;
  const validos = itens.flatMap((i) => {
    const r = itemSugestaoSchema.safeParse(i);
    return r.success ? [r.data] : [];
  });
  return validos.length > 0 ? validos : null;
}

/** Busca só o que as abas pedidas precisam. Bloco indisponível (migration ausente) vira vazio; erro de consulta lança. */
export async function coletarDadosDoPdfAtendimento(ctx: ContextoV2, abas: AbaDoPdfAtendimento[]): Promise<DadosDoPdfAtendimento> {
  const admin: SupabaseClient = ctx.admin;
  const quer = (a: AbaDoPdfAtendimento) => abas.includes(a);
  const dado = async <T,>(bloco: "visao_geral" | "atendentes" | "canais", filtros: ContextoV2["filtros"], essencial: boolean): Promise<T | null> => {
    const r = await consultarBloco(admin, ctx.orgId, bloco, filtros, ctx.tz);
    if (r.ok) return (r.data ?? null) as T | null;
    if (r.motivo === "erro" && essencial) throw new Error(`consulta ${bloco} falhou`);
    return null;
  };
  const [visaoGeral, anterior, atendentesBrutos, canais, sugestoes] = await Promise.all([
    quer("visao_geral") ? dado<VisaoGeralPdf>("visao_geral", ctx.filtros, true) : null,
    // O período anterior é só comparação: se falhar, o PDF sai sem a variação.
    quer("visao_geral") ? dado<VisaoGeralPdf>("visao_geral", periodoAnterior(ctx.filtros), false).catch(() => null) : null,
    quer("atendentes") ? dado<{ user_id: string | null }[]>("atendentes", ctx.filtros, true) : null,
    quer("canais") ? dado<LinhaCanalPdf[]>("canais", ctx.filtros, true) : null,
    quer("sugestoes") ? ultimasSugestoes(ctx) : null,
  ]);
  const atendentes = Array.isArray(atendentesBrutos) ? ((await comNomesDosAtendentes(atendentesBrutos)) as LinhaAtendentePdf[]) : [];
  return {
    abas,
    periodo: { de: diaNoFuso(new Date(ctx.filtros.from), ctx.tz), ate: diaNoFuso(new Date(Date.parse(ctx.filtros.to) - 1), ctx.tz) },
    filtrosTexto: textoDosFiltros(ctx),
    visaoGeral: visaoGeral && typeof visaoGeral === "object" ? visaoGeral : null,
    anterior: anterior && typeof anterior === "object" ? anterior : null,
    atendentes,
    canais: Array.isArray(canais) ? canais : [],
    estrelas: visaoGeral?.avaliacao ?? null,
    sugestoes,
  };
}
