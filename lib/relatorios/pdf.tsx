/**
 * O PDF do relatório, gerado no servidor (`@react-pdf/renderer`, o mesmo do
 * export de conversa). Serve ao botão "Baixar PDF" e ao envio agendado.
 * Modelo "Relatório Gerencial": só as abas pedidas, resumo comparado ao
 * período anterior e gráficos em SVG (`pdf-graficos.tsx`).
 */
import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import React from "react";

import { ABAS_DO_PDF, ROTULO_DA_ABA, type AbaDoPdf } from "./abas";
import type { Cartao, DadosDoPdf } from "./coletar";
import { BarraDeMeta, Linha, Rosca, Seta } from "./pdf-graficos";
import type { DadosDoRastreador, TipoDeConversao } from "./rastreador";

// Modelo "Executivo" (spec 2026-12-17). Tema sempre claro.
export const COR = {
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

export const s = StyleSheet.create({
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
  logo: { height: 26, maxWidth: 160, objectFit: "contain", marginBottom: 4 },
  marcaTexto: { fontSize: 11, fontFamily: "Helvetica-Bold", color: "#ffffff", marginBottom: 2 },
  gerado: { fontSize: 8, color: "#ffffff", opacity: 0.7, marginTop: 3 },
  cartoes: { flexDirection: "row", gap: 8, marginTop: 14 },
  cartao: { flex: 1, borderWidth: 1, borderColor: COR.linha, borderRadius: 6, padding: 9 },
  cartaoValor: { fontSize: 15, fontFamily: "Helvetica-Bold", marginTop: 3 },
  variacao: { flexDirection: "row", alignItems: "center", marginTop: 4, fontSize: 7 },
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

export const n = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString("pt-BR"));
const brl = (c: number, moeda: string) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: moeda });
const usd = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "USD" });
export const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%` : "0,0%");
export const dataBr = (ymd: string) => ymd.split("-").reverse().join("/");
export function duracao(sg: number | null): string {
  if (sg === null) return "—";
  if (sg < 60) return `${Math.round(sg)}s`;
  const m = Math.round(sg / 60);
  return m < 60 ? `${m}min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

/** O período como aparece na faixa do topo. */
export function textoDoPeriodo(p: { de: string; ate: string }): string {
  return p.de === p.ate ? dataBr(p.de) : `${dataBr(p.de)} a ${dataBr(p.ate)}`;
}

export function Titulo({ children }: { children: string }) {
  return (
    <View style={s.h2Linha}>
      <View style={s.h2Barra} />
      <Text style={s.h2}>{children}</Text>
    </View>
  );
}

export function Numero({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <View style={s.num}>
      <Text style={s.numRotulo}>{rotulo}</Text>
      <Text style={s.numValor}>{valor}</Text>
    </View>
  );
}

export function Tabela({ colunas, linhas }: { colunas: { titulo: string; largura: number }[]; linhas: string[][] }) {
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
    <View>
      <View style={s.numeros}>
        <Numero rotulo="Leads" valor={n(r.leads)} />
        <Numero rotulo="Com rastreio" valor={n(r.com_rastreio)} />
        <Numero rotulo="Vendas" valor={n(r.vendas)} />
        <Numero rotulo="Conversão" valor={pct(r.vendas, r.leads)} />
        <Numero rotulo="Envios pulados" valor={n(r.plataformas.meta_ads.pulados + r.plataformas.google_ads.pulados)} />
      </View>
      <View style={s.colunas}>
        <ColunaDeTipos titulo="Meta" cor={COR.meta} tipos={r.tipos.meta_ads} />
        <ColunaDeTipos titulo="Google" cor={COR.google} tipos={r.tipos.google_ads} />
      </View>
    </View>
  );
}


/** Comparação de um cartão do resumo com o período anterior. */
export function variacao(atual: number | null, anterior: number | null): string {
  if (atual === null) return "indisponível";
  if (anterior === null || anterior === 0) return "sem base";
  if (atual === anterior) return "igual ao período anterior";
  const p = Math.round((Math.abs(atual - anterior) / anterior) * 100);
  return `${atual > anterior ? "▲" : "▼"} ${p}% vs período anterior`;
}

/** Data URI de logo utilizável pelo `<Image>`; qualquer outra coisa vira nome em texto. */
export function logoValida(logo: string | null): string | null {
  if (logo === null || logo.length < 100) return null;
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(logo);
  if (!m) return null;
  // O corpo precisa começar pela assinatura do formato declarado: corpo corrompido vira nome em texto.
  const assinatura = m[1] === "png" ? "iVBORw0KGgo" : "/9j/";
  return m[2]!.startsWith(assinatura) ? logo : null;
}

export function partesNoFuso(d: Date, tz: string) {
  let f: Intl.DateTimeFormat;
  try {
    f = new Intl.DateTimeFormat("pt-BR", { timeZone: tz, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  } catch {
    f = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  }
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { data: `${p.day}/${p.month}/${p.year}`, hora: `${p.hour}:${p.minute}` };
}

function CartaoDoResumo({ rotulo, c, valor }: { rotulo: string; c: Cartao; valor: (v: number) => string }) {
  const frase = variacao(c.atual, c.anterior);
  const sobe = frase.startsWith("▲");
  const desce = frase.startsWith("▼");
  const cor = sobe ? COR.ok : desce ? "#dc2626" : COR.suave;
  return (
    <View style={s.cartao}>
      <Text style={s.numRotulo}>{rotulo}</Text>
      <Text style={s.cartaoValor}>{c.atual === null ? "indisponível" : valor(c.atual)}</Text>
      {c.atual === null ? null : (
        <View style={s.variacao}>
          {sobe || desce ? <Seta sobe={sobe} cor={cor} /> : null}
          <Text style={{ color: cor }}>{sobe || desce ? frase.slice(2) : frase}</Text>
        </View>
      )}
    </View>
  );
}

function Secao({ aba, children }: { aba: AbaDoPdf; children: React.ReactNode }) {
  return (
    <View style={s.secao}>
      {/* A seção quebra entre páginas; o título não fica órfão no pé da página. */}
      <View minPresenceAhead={60}>
        <Titulo>{ROTULO_DA_ABA[aba]}</Titulo>
      </View>
      {children}
    </View>
  );
}

export const Aviso = ({ children }: { children: string }) => <Text style={s.nada}>{children}</Text>;

function conteudoDaAba(aba: AbaDoPdf, d: DadosDoPdf, moeda: string): React.ReactNode {
  const vazio = <Aviso>Nenhum dado no período</Aviso>;
  switch (aba) {
    case "atendimento": {
      const a = d.atendimento;
      if (!a) return null;
      if (a.conversas === 0 && a.enviadas === 0 && a.recebidas === 0) return vazio;
      return (
        <>
          <View style={s.numeros}>
            <Numero rotulo="Conversas" valor={n(a.conversas)} />
            <Numero rotulo="Ativas" valor={n(a.ativas)} />
            <Numero rotulo="IA pausada" valor={n(a.pausadas)} />
            <Numero rotulo="1ª resposta (mediana)" valor={duracao(a.primeira_resposta_s)} />
            <Numero rotulo="Mensagens enviadas" valor={n(a.enviadas)} />
            <Numero rotulo="Enviadas pela IA" valor={n(a.enviadas_ia)} />
            <Numero rotulo="Recebidas" valor={n(a.recebidas)} />
          </View>
          <Linha serie={a.por_dia} cor={COR.destaque} />
          <Rosca fatias={a.canais} />
          {a.atendentes.length > 0 ? (
            <Tabela
              colunas={[{ titulo: "Atendente", largura: 46 }, { titulo: "Conversas", largura: 18 }, { titulo: "Mensagens", largura: 18 }, { titulo: "Vendas", largura: 18 }]}
              linhas={a.atendentes.map((x) => [x.nome, n(x.conversas), n(x.mensagens), n(x.vendas)])}
            />
          ) : null}
        </>
      );
    }
    case "templates": {
      const t = d.templates;
      if (!t) return null;
      if (t.enviados === 0) return vazio;
      return (
        <View style={s.numeros}>
          <Numero rotulo="Templates enviados" valor={n(t.enviados)} />
          <Numero rotulo="Taxa de resposta" valor={pct(t.respondidos, t.enviados)} />
          <Numero rotulo="Gasto estimado (templates)" valor={usd(t.gasto_usd)} />
        </View>
      );
    }
    case "leads": {
      const l = d.leads;
      if (!l) return null;
      if (l.leads === 0 && l.vendas === 0) return vazio;
      return (
        <>
          <View style={s.numeros}>
            <Numero rotulo="Leads" valor={n(l.leads)} />
            <Numero rotulo="Viraram venda" valor={n(l.convertidos)} />
            <Numero rotulo="Conversão" valor={pct(l.convertidos, l.leads)} />
            <Numero rotulo="Vendas" valor={n(l.vendas)} />
            <Numero rotulo="Receita" valor={brl(l.receita_cents, moeda)} />
            <Numero rotulo="Ticket médio" valor={brl(l.vendas > 0 ? l.receita_cents / l.vendas : 0, moeda)} />
          </View>
          <Linha serie={l.por_dia} cor={COR.ok} />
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
        </>
      );
    }
    case "metas": {
      const m = d.metas;
      if (!m) return null;
      if (m.alvo === 0 && m.realizado === 0 && m.produtos_itens === 0) return vazio;
      return (
        <>
          <View style={s.numeros}>
            <Numero rotulo="Meta de vendas" valor={m.alvo > 0 ? n(m.alvo) : "sem meta"} />
            <Numero rotulo="Vendas realizadas" valor={n(m.realizado)} />
            <Numero rotulo="Atingimento" valor={m.alvo > 0 ? pct(m.realizado, m.alvo) : "—"} />
            <Numero rotulo="Itens vendidos" valor={n(m.produtos_itens)} />
            <Numero rotulo="Receita de produtos" valor={brl(m.produtos_receita_cents, moeda)} />
          </View>
          <BarraDeMeta alvo={m.alvo} realizado={m.realizado} cor={COR.destaque} />
          {m.top_produtos.length > 0 ? (
            <Tabela
              colunas={[{ titulo: "Produto", largura: 60 }, { titulo: "Qtd", largura: 15 }, { titulo: "Receita", largura: 25 }]}
              linhas={m.top_produtos.map((p) => [p.nome, n(p.quantidade), brl(p.receita_cents, moeda)])}
            />
          ) : null}
        </>
      );
    }
    case "funil": {
      const f = d.funil;
      if (!f) return null;
      if (f.funis.length === 0) return vazio;
      return (
        <Tabela
          colunas={[{ titulo: "Funil", largura: 60 }, { titulo: "Leads", largura: 15 }, { titulo: "Valor", largura: 25 }]}
          linhas={f.funis.map((x) => [x.nome, n(x.leads), brl(x.valor_cents, moeda)])}
        />
      );
    }
    case "rastreador":
      return d.rastreador ? <Rastreador r={d.rastreador} /> : null;
    case "ia": {
      const ia = d.ia;
      if (!ia) return null;
      if (ia.tokens === 0 && ia.turnos === 0) return vazio;
      return (
        <View style={s.numeros}>
          <Numero rotulo="Tokens de IA" valor={n(ia.tokens)} />
          <Numero rotulo="Atendimentos da IA" valor={n(ia.turnos)} />
          <Numero rotulo="Custo estimado (IA)" valor={usd(ia.custo_cents / 100)} />
        </View>
      );
    }
  }
}

type Opcoes = { empresa: string; sistema: string; moeda: string; logo: string | null; geradoEm: Date; tz: string };

function Relatorio({ d, o }: { d: DadosDoPdf; o: Opcoes }) {
  const logo = logoValida(o.logo);
  const g = partesNoFuso(o.geradoEm, o.tz);
  const r = d.resumo;
  return (
    <Document title={`Relatório Gerencial ${o.empresa}`}>
      <Page size="A4" style={s.pagina}>
        <View style={s.topo}>
          {logo ? <Image src={logo} style={s.logo} /> : <Text style={s.marcaTexto}>{o.sistema}</Text>}
          <Text style={s.titulo}>{`Relatório Gerencial · ${o.empresa}`}</Text>
          <Text style={s.sub}>{`Período analisado: ${textoDoPeriodo(d.periodo)}`}</Text>
          <Text style={s.gerado}>{`Gerado em ${g.data} às ${g.hora}`}</Text>
        </View>
        <View style={s.corpo}>
          <View style={s.cartoes} wrap={false}>
            <CartaoDoResumo rotulo="Conversas" c={r.conversas} valor={n} />
            <CartaoDoResumo rotulo="Leads" c={r.leads} valor={n} />
            <CartaoDoResumo rotulo="Vendas" c={r.vendas} valor={n} />
            <CartaoDoResumo rotulo="Receita" c={r.receita_cents} valor={(v) => brl(v, o.moeda)} />
          </View>
          {ABAS_DO_PDF.filter((aba) => d.abas.includes(aba)).map((aba) => (
            <Secao key={aba} aba={aba}>
              {conteudoDaAba(aba, d, o.moeda) ?? <Aviso>Não foi possível carregar esta seção</Aviso>}
            </Secao>
          ))}
        </View>
        <Text
          style={s.rodape}
          render={({ pageNumber, totalPages }) => `${o.sistema} · Relatório gerado automaticamente pelo sistema · Gerado em ${g.data} · página ${pageNumber} de ${totalPages}`}
          fixed
        />
      </Page>
    </Document>
  );
}

/** A árvore do documento (exposta para teste: o PDF sai comprimido). */
export function montarRelatorio(dados: DadosDoPdf, opcoes: Opcoes): React.ReactElement {
  return <Relatorio d={dados} o={opcoes} />;
}

export async function gerarPdfDoRelatorio(dados: DadosDoPdf, opcoes: Opcoes): Promise<Buffer> {
  return renderToBuffer(montarRelatorio(dados, opcoes) as Parameters<typeof renderToBuffer>[0]);
}
