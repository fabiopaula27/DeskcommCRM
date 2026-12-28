/**
 * Relatórios › Rastreador de conversões: soma pura do que a rota leu
 * (spec docs/superpowers/specs/2026-12-08-relatorios-rastreador-design.md).
 * A venda conta pela ORIGEM REAL do contato, não pela plataforma do envio.
 */

export type Plataforma = "meta_ads" | "google_ads";
export const PLATAFORMAS: Plataforma[] = ["meta_ads", "google_ads"];

export type ContatoDoPeriodo = { created_at: string; ad_platform: string | null };
export type VendaDoPeriodo = { value_cents: number | null; ad_platform: string | null };
export type EnvioDoPeriodo = { platform: string; status: string; reason: string | null; event_name: string };
export type CliqueDoPeriodo = { plataforma: Plataforma };

export type ResumoDaPlataforma = {
  leads: number;
  cliques: number;
  vendas: number;
  receita_cents: number;
  enviados: number;
  pendentes: number;
  /** Envios que o sistema não tentou por um motivo do lead (status `skipped`). */
  pulados: number;
  recusados: number;
  /** Envios do recorte extra: "outra origem" na Meta, "sem clique" no Google. */
  extras: number;
  motivos: { motivo: string; total: number }[];
};

export type TipoDeConversao = { evento: string; rotulo: string; total: number };

export type ContextoDeRotulos = { etapas: Map<string, string>; regrasGoogle: Map<string, string> };

export type DadosDoRastreador = {
  disponivel: true;
  leads: number;
  com_rastreio: number;
  sem_rastreio: number;
  vendas: number;
  taxa: number;
  plataformas: Record<Plataforma, ResumoDaPlataforma>;
  tipos: Record<Plataforma, TipoDeConversao[]>;
  por_dia: { dia: string; meta: number; google: number; sem: number }[];
};

const EVENTO_EXTRA: Record<Plataforma, string> = {
  meta_ads: "PurchaseOutraOrigem",
  google_ads: "PurchaseSemCliqueGoogle",
};

const ROTULOS_FIXOS: Record<string, string> = {
  Lead: "Lead",
  LeadSubmitted: "Lead enviado",
  QualifiedLead: "Lead qualificado",
  Purchase: "Purchase (venda)",
  PurchaseOutraOrigem: "Venda de outra origem",
  PurchaseSemCliqueGoogle: "Venda sem clique (telefone)",
};

/** Motivos de pulo do lead, em palavras de quem opera. Código desconhecido: `undefined`. */
const ROTULOS_DE_MOTIVO: Record<string, string> = {
  sem_atribuicao: "Sem identificador do anúncio",
  sem_contato: "Sem contato",
  plataforma_desconhecida: "Plataforma desconhecida",
  anterior_a_configuracao: "Antes da regra ser ligada",
};

export function rotuloDoMotivo(codigo: string): string | undefined {
  return Object.hasOwn(ROTULOS_DE_MOTIVO, codigo) ? ROTULOS_DE_MOTIVO[codigo] : undefined;
}

const PREFIXO_ETAPA = "MetaEtapa:";

/** Rótulo legível de um evento enviado; nunca lança. */
export function rotuloDoEvento(plataforma: Plataforma, evento: string, ctx: ContextoDeRotulos): string {
  const fixo = Object.hasOwn(ROTULOS_FIXOS, evento) ? ROTULOS_FIXOS[evento] : undefined;
  if (fixo) return fixo;
  if (evento.startsWith(PREFIXO_ETAPA)) {
    const nome = ctx.etapas.get(evento.slice(PREFIXO_ETAPA.length));
    return nome ? `Etapa: ${nome}` : "Etapa removida";
  }
  if (plataforma === "google_ads") return ctx.regrasGoogle.get(evento) ?? evento;
  return evento;
}

function ehPlataforma(v: string | null): v is Plataforma {
  return v === "meta_ads" || v === "google_ads";
}

function vazio(): ResumoDaPlataforma {
  return { leads: 0, cliques: 0, vendas: 0, receita_cents: 0, enviados: 0, pendentes: 0, pulados: 0, recusados: 0, extras: 0, motivos: [] };
}

/** Dias do período no fuso, "YYYY-MM-DD", do primeiro ao último. */
export function diasDoPeriodo(from: Date, to: Date, tz: string): string[] {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  const fim = f.format(to);
  const dias: string[] = [];
  for (let t = from.getTime(); dias.length < 400; t += 86_400_000) {
    const d = f.format(new Date(t));
    if (dias.at(-1) !== d) dias.push(d);
    if (d >= fim) break;
  }
  return dias;
}

export function resumirRastreador(
  entrada: {
    contatos: ContatoDoPeriodo[];
    vendas: VendaDoPeriodo[];
    envios: EnvioDoPeriodo[];
    cliques: CliqueDoPeriodo[];
  },
  dias: string[],
  tz: string,
  ctx: ContextoDeRotulos = { etapas: new Map(), regrasGoogle: new Map() },
): DadosDoRastreador {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  const plataformas: Record<Plataforma, ResumoDaPlataforma> = { meta_ads: vazio(), google_ads: vazio() };
  const porDia = new Map(dias.map((d) => [d, { dia: d, meta: 0, google: 0, sem: 0 }]));

  let comRastreio = 0;
  for (const c of entrada.contatos) {
    const ponto = porDia.get(f.format(new Date(c.created_at)));
    if (ehPlataforma(c.ad_platform)) {
      comRastreio++;
      plataformas[c.ad_platform].leads++;
      if (ponto) ponto[c.ad_platform === "meta_ads" ? "meta" : "google"]++;
    } else if (ponto) ponto.sem++;
  }

  for (const v of entrada.vendas) {
    if (!ehPlataforma(v.ad_platform)) continue;
    plataformas[v.ad_platform].vendas++;
    plataformas[v.ad_platform].receita_cents += v.value_cents ?? 0;
  }

  for (const c of entrada.cliques) plataformas[c.plataforma].cliques++;

  const motivos: Record<Plataforma, Map<string, number>> = { meta_ads: new Map(), google_ads: new Map() };
  const porTipo: Record<Plataforma, Map<string, number>> = { meta_ads: new Map(), google_ads: new Map() };
  for (const e of entrada.envios) {
    if (!ehPlataforma(e.platform)) continue;
    const p = plataformas[e.platform];
    if (e.status === "sent") {
      p.enviados++;
      porTipo[e.platform].set(e.event_name, (porTipo[e.platform].get(e.event_name) ?? 0) + 1);
    }
    else if (e.status === "error") p.recusados++;
    else if (e.status === "skipped") p.pulados++;
    else p.pendentes++;
    if (e.event_name === EVENTO_EXTRA[e.platform]) p.extras++;
    if (e.status !== "sent" && e.reason) motivos[e.platform].set(e.reason, (motivos[e.platform].get(e.reason) ?? 0) + 1);
  }
  for (const k of PLATAFORMAS)
    plataformas[k].motivos = [...motivos[k].entries()]
      .map(([motivo, total]) => ({ motivo, total }))
      .sort((a, b) => b.total - a.total || a.motivo.localeCompare(b.motivo));

  const tipos: Record<Plataforma, TipoDeConversao[]> = { meta_ads: [], google_ads: [] };
  for (const k of PLATAFORMAS)
    tipos[k] = [...porTipo[k].entries()]
      .map(([evento, total]) => ({ evento, rotulo: rotuloDoEvento(k, evento, ctx), total }))
      .sort((a, b) => b.total - a.total || a.rotulo.localeCompare(b.rotulo));

  const leads = entrada.contatos.length;
  const vendas = entrada.vendas.length;
  return {
    disponivel: true,
    leads,
    com_rastreio: comRastreio,
    sem_rastreio: leads - comRastreio,
    vendas,
    taxa: leads > 0 ? vendas / leads : 0,
    plataformas,
    tipos,
    por_dia: [...porDia.values()],
  };
}
