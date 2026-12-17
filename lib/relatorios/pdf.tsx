/**
 * O PDF do relatório, gerado no servidor (`@react-pdf/renderer`, o mesmo do
 * export de conversa). Serve ao botão "Baixar PDF" e ao envio agendado.
 * Gráficos são barras desenhadas com `View` — sem dependência de navegador.
 */
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import React from "react";

import type { DadosDoPdf } from "./coletar";
import type { DadosDoRastreador, TipoDeConversao } from "./rastreador";

// Modelo "Executivo" (spec 2026-12-17). Tema sempre claro.
const COR = {
  texto: "#111827",
  suave: "#6b7390",
  linha: "#e3e6ee",
  zebra: "#f5f7fb",
  faixa: "#0b1638",
  periodo: "#8fb3ff",
  destaque: "#1d4ed8",
  meta: "#1d4ed8",
  google: "#16a34a",
  ok: "#16a34a",
  vazio: "#eef1f7",
};

const s = StyleSheet.create({
  pagina: { paddingTop: 0, paddingBottom: 40, paddingHorizontal: 0, fontSize: 9, color: COR.texto, fontFamily: "Helvetica", backgroundColor: "#ffffff" },
  corpo: { paddingHorizontal: 32 },
  topo: { backgroundColor: COR.faixa, paddingVertical: 16, paddingHorizontal: 32, marginBottom: 6 },
  marca: { fontSize: 8, color: "#ffffff", opacity: 0.7 },
  titulo: { fontSize: 18, fontFamily: "Helvetica-Bold", color: "#ffffff", marginTop: 3 },
  sub: { fontSize: 10, color: COR.periodo, marginTop: 3 },
  secao: { marginTop: 16 },
  h2Linha: { flexDirection: "row", alignItems: "stretch", marginBottom: 8 },
  h2Barra: { width: 3, backgroundColor: COR.destaque, marginRight: 6 },
  h2: { fontSize: 12, fontFamily: "Helvetica-Bold", flex: 1 },
  numeros: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  num: { borderWidth: 1, borderColor: COR.linha, borderRadius: 6, paddingVertical: 6, paddingHorizontal: 9, minWidth: 100 },
  numRotulo: { fontSize: 7, color: COR.suave },
  numValor: { fontSize: 13, fontFamily: "Helvetica-Bold", marginTop: 2 },
  barras: { flexDirection: "row", alignItems: "flex-end", height: 60, gap: 1, marginTop: 10 },
  tabela: { marginTop: 8 },
  linha: { flexDirection: "row", paddingVertical: 4, paddingHorizontal: 4 },
  cab: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: COR.linha, paddingBottom: 3, paddingHorizontal: 4, color: COR.suave, fontSize: 8 },
  colunas: { flexDirection: "row", gap: 12, marginTop: 10 },
  coluna: { flex: 1, borderWidth: 1, borderColor: COR.linha, borderRadius: 6, padding: 8 },
  colunaTitulo: { fontSize: 10, fontFamily: "Helvetica-Bold", marginBottom: 6 },
  tipo: { flexDirection: "row", alignItems: "flex-start", paddingVertical: 3, borderBottomWidth: 0.5, borderBottomColor: COR.linha, borderBottomStyle: "dotted" },
  tipoRotulo: { flex: 1, paddingRight: 6 },
  tipoTotal: { fontFamily: "Helvetica-Bold", textAlign: "right", minWidth: 28 },
  nada: { color: COR.suave },
  rodape: { position: "absolute", bottom: 18, left: 32, right: 32, fontSize: 7, color: COR.suave, textAlign: "center" },
});

const n = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString("pt-BR"));
const brl = (c: number, moeda: string) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: moeda });
const usd = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "USD" });
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%` : "0,0%");
const dataBr = (ymd: string) => ymd.split("-").reverse().join("/");
function duracao(sg: number | null): string {
  if (sg === null) return "—";
  if (sg < 60) return `${Math.round(sg)}s`;
  const m = Math.round(sg / 60);
  return m < 60 ? `${m}min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

/** O período como aparece na faixa do topo. */
export function textoDoPeriodo(p: { de: string; ate: string }): string {
  return p.de === p.ate ? dataBr(p.de) : `${dataBr(p.de)} a ${dataBr(p.ate)}`;
}

function Titulo({ children }: { children: string }) {
  return (
    <View style={s.h2Linha}>
      <View style={s.h2Barra} />
      <Text style={s.h2}>{children}</Text>
    </View>
  );
}

function Numero({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <View style={s.num}>
      <Text style={s.numRotulo}>{rotulo}</Text>
      <Text style={s.numValor}>{valor}</Text>
    </View>
  );
}

function Barras({ serie, cor }: { serie: { total: number }[]; cor: string }) {
  const pico = Math.max(1, ...serie.map((x) => x.total));
  return (
    <View style={s.barras}>
      {serie.map((x, i) => (
        <View
          key={i}
          style={{ flex: 1, height: `${Math.max(2, (x.total / pico) * 100)}%`, backgroundColor: x.total ? cor : COR.vazio, borderTopLeftRadius: 1, borderTopRightRadius: 1 }}
        />
      ))}
    </View>
  );
}

function Tabela({ colunas, linhas }: { colunas: { titulo: string; largura: number }[]; linhas: string[][] }) {
  return (
    <View style={s.tabela}>
      <View style={s.cab}>
        {colunas.map((c) => (
          <Text key={c.titulo} style={{ width: `${c.largura}%`, paddingRight: 4 }}>{c.titulo}</Text>
        ))}
      </View>
      {linhas.map((l, i) => (
        <View key={i} style={[s.linha, { backgroundColor: i % 2 === 1 ? COR.zebra : "#ffffff" }]} wrap={false}>
          {l.map((v, j) => (
            <Text key={j} style={{ width: `${colunas[j]?.largura ?? 10}%`, paddingRight: 4 }}>{v}</Text>
          ))}
        </View>
      ))}
    </View>
  );
}

function ColunaDeTipos({ titulo, cor, tipos }: { titulo: string; cor: string; tipos: TipoDeConversao[] }) {
  return (
    <View style={[s.coluna, { borderTopWidth: 3, borderTopColor: cor }]}>
      <Text style={[s.colunaTitulo, { color: cor }]}>{titulo}</Text>
      {tipos.length === 0 ? (
        <Text style={s.nada}>Nenhum envio no período.</Text>
      ) : (
        tipos.map((t) => (
          <View key={t.evento} style={s.tipo} wrap={false}>
            <Text style={s.tipoRotulo}>{t.rotulo}</Text>
            <Text style={s.tipoTotal}>{n(t.total)}</Text>
          </View>
        ))
      )}
    </View>
  );
}

function Rastreador({ r }: { r: DadosDoRastreador }) {
  return (
    <View style={s.secao} wrap={false}>
      <Titulo>Rastreador de conversões</Titulo>
      <View style={s.numeros}>
        <Numero rotulo="Leads" valor={n(r.leads)} />
        <Numero rotulo="Com rastreio" valor={n(r.com_rastreio)} />
        <Numero rotulo="Vendas" valor={n(r.vendas)} />
        <Numero rotulo="Conversão" valor={pct(r.vendas, r.leads)} />
      </View>
      <View style={s.colunas}>
        <ColunaDeTipos titulo="Meta" cor={COR.meta} tipos={r.tipos.meta_ads} />
        <ColunaDeTipos titulo="Google" cor={COR.google} tipos={r.tipos.google_ads} />
      </View>
    </View>
  );
}

function Relatorio({ d, empresa, sistema, moeda }: { d: DadosDoPdf; empresa: string; sistema: string; moeda: string }) {
  const a = d.atendimento;
  const l = d.leads;
  return (
    <Document title={`Relatório ${empresa}`}>
      <Page size="A4" style={s.pagina}>
        <View style={s.topo}>
          <Text style={s.marca}>{sistema}</Text>
          <Text style={s.titulo}>Relatório · {empresa}</Text>
          <Text style={s.sub}>{textoDoPeriodo(d.periodo)}</Text>
        </View>
        <View style={s.corpo}>

        {a ? (
          <View style={s.secao}>
            <Titulo>Atendimento</Titulo>
            <View style={s.numeros}>
              <Numero rotulo="Conversas" valor={n(a.conversas)} />
              <Numero rotulo="Ativas" valor={n(a.ativas)} />
              <Numero rotulo="IA pausada" valor={n(a.pausadas)} />
              <Numero rotulo="1ª resposta (mediana)" valor={duracao(a.primeira_resposta_s)} />
              <Numero rotulo="Mensagens enviadas" valor={n(a.enviadas)} />
              <Numero rotulo="Enviadas pela IA" valor={n(a.enviadas_ia)} />
              <Numero rotulo="Recebidas" valor={n(a.recebidas)} />
            </View>
            {a.por_dia.length > 1 ? <Barras serie={a.por_dia} cor={COR.destaque} /> : null}
            {a.atendentes.length > 0 ? (
              <Tabela
                colunas={[{ titulo: "Atendente", largura: 46 }, { titulo: "Conversas", largura: 18 }, { titulo: "Mensagens", largura: 18 }, { titulo: "Vendas", largura: 18 }]}
                linhas={a.atendentes.map((x) => [x.nome, n(x.conversas), n(x.mensagens), n(x.vendas)])}
              />
            ) : null}
          </View>
        ) : null}

        {l ? (
          <View style={s.secao} wrap={false}>
            <Titulo>Leads e vendas</Titulo>
            <View style={s.numeros}>
              <Numero rotulo="Leads" valor={n(l.leads)} />
              <Numero rotulo="Viraram venda" valor={n(l.convertidos)} />
              <Numero rotulo="Conversão" valor={pct(l.convertidos, l.leads)} />
              <Numero rotulo="Vendas" valor={n(l.vendas)} />
              <Numero rotulo="Receita" valor={brl(l.receita_cents, moeda)} />
              <Numero rotulo="Ticket médio" valor={brl(l.vendas > 0 ? l.receita_cents / l.vendas : 0, moeda)} />
            </View>
            {l.por_dia.length > 1 ? <Barras serie={l.por_dia} cor={COR.ok} /> : null}
            {l.origens.length > 0 ? (
              <Text style={{ marginTop: 8, color: COR.suave }}>
                Origens: {l.origens.slice(0, 6).map((o) => `${o.rotulo} (${n(o.total)})`).join(" · ")}
              </Text>
            ) : null}
            {l.vendedores.length > 0 ? (
              <Tabela
                colunas={[{ titulo: "Vendedor", largura: 46 }, { titulo: "Leads", largura: 16 }, { titulo: "Vendas", largura: 16 }, { titulo: "Receita", largura: 22 }]}
                linhas={l.vendedores.map((x) => [x.nome, n(x.leads), n(x.vendas), brl(x.receita_cents, moeda)])}
              />
            ) : null}
          </View>
        ) : null}

        {d.funil && d.funil.funis.length > 0 ? (
          <View style={s.secao} wrap={false}>
            <Titulo>Funil</Titulo>
            <Tabela
              colunas={[{ titulo: "Funil", largura: 60 }, { titulo: "Leads", largura: 15 }, { titulo: "Valor", largura: 25 }]}
              linhas={d.funil.funis.map((f) => [f.nome, n(f.leads), brl(f.valor_cents, moeda)])}
            />
          </View>
        ) : null}

        {d.metas ? (
          <View style={s.secao} wrap={false}>
            <Titulo>Metas e produtos</Titulo>
            <View style={s.numeros}>
              <Numero rotulo="Meta de vendas" valor={d.metas.alvo > 0 ? n(d.metas.alvo) : "sem meta"} />
              <Numero rotulo="Vendas realizadas" valor={n(d.metas.realizado)} />
              <Numero rotulo="Atingimento" valor={d.metas.alvo > 0 ? pct(d.metas.realizado, d.metas.alvo) : "—"} />
              <Numero rotulo="Itens vendidos" valor={n(d.metas.produtos_itens)} />
              <Numero rotulo="Receita de produtos" valor={brl(d.metas.produtos_receita_cents, moeda)} />
            </View>
            {d.metas.top_produtos.length > 0 ? (
              <Tabela
                colunas={[{ titulo: "Produto", largura: 60 }, { titulo: "Qtd", largura: 15 }, { titulo: "Receita", largura: 25 }]}
                linhas={d.metas.top_produtos.map((p) => [p.nome, n(p.quantidade), brl(p.receita_cents, moeda)])}
              />
            ) : null}
          </View>
        ) : null}

        {d.templates || d.ia ? (
          <View style={s.secao} wrap={false}>
            <Titulo>Templates e IA</Titulo>
            <View style={s.numeros}>
              {d.templates ? <Numero rotulo="Templates enviados" valor={n(d.templates.enviados)} /> : null}
              {d.templates ? <Numero rotulo="Taxa de resposta" valor={pct(d.templates.respondidos, d.templates.enviados)} /> : null}
              {d.templates ? <Numero rotulo="Gasto estimado (templates)" valor={`~ ${usd(d.templates.gasto_usd)}`} /> : null}
              {d.ia ? <Numero rotulo="Tokens de IA" valor={n(d.ia.tokens)} /> : null}
              {d.ia ? <Numero rotulo="Atendimentos da IA" valor={n(d.ia.turnos)} /> : null}
              {d.ia ? <Numero rotulo="Custo estimado (IA)" valor={usd(d.ia.custo_cents / 100)} /> : null}
            </View>
          </View>
        ) : null}

        {d.rastreador ? <Rastreador r={d.rastreador} /> : null}
        </View>

        <Text style={s.rodape} render={({ pageNumber, totalPages }) => `${sistema} · página ${pageNumber} de ${totalPages}`} fixed />
      </Page>
    </Document>
  );
}

type Opcoes = { empresa: string; sistema: string; moeda: string };

/** A árvore do documento (exposta para teste: o PDF sai comprimido). */
export function montarRelatorio(dados: DadosDoPdf, opcoes: Opcoes): React.ReactElement {
  return <Relatorio d={dados} empresa={opcoes.empresa} sistema={opcoes.sistema} moeda={opcoes.moeda} />;
}

export async function gerarPdfDoRelatorio(dados: DadosDoPdf, opcoes: Opcoes): Promise<Buffer> {
  return renderToBuffer(montarRelatorio(dados, opcoes) as Parameters<typeof renderToBuffer>[0]);
}
