/**
 * Os números da Home, calculados de uma lista de leads já filtrada (org e,
 * para quem atende, só os dele). Função pura: a página lê, esta aqui conta.
 * Toda data é lida no FUSO DA ORGANIZAÇÃO — o lead das 23:30 de São Paulo
 * pertence àquele dia, não ao dia UTC seguinte.
 */

export type LeadDaHome = {
  created_at: string;
  status: string;
  closed_at: string | null;
  updated_at: string;
  value_cents: number | null;
  source: string | null;
};

export type PontoDaSerie = { chave: string; leads: number; vendas: number; receitaCents: number };

export type ResumoDaHome = {
  totalLeads: number;
  leadsHoje: number;
  leadsMes: number;
  vendasMes: number;
  receitaMesCents: number;
  abertos: number;
  totalGanhos: number;
  /** ganhos ÷ total, de 0 a 1. */
  taxaConversao: number;
  serie30d: PontoDaSerie[];
  serie12m: PontoDaSerie[];
  canais30d: { source: string; total: number }[];
};

function formatadorDeDia(fuso: string): (d: Date) => string {
  let f: Intl.DateTimeFormat;
  try {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" });
  } catch {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" });
  }
  return (d) => f.format(d); // "YYYY-MM-DD"
}

function vazio(chave: string): PontoDaSerie {
  return { chave, leads: 0, vendas: 0, receitaCents: 0 };
}

export function resumirHome(leads: LeadDaHome[], agora: Date, fuso: string): ResumoDaHome {
  const dia = formatadorDeDia(fuso);
  const hoje = dia(agora);
  const mesAtual = hoje.slice(0, 7);

  // 30 dias corridos terminando hoje (meio-dia evita tropeço de horário de verão).
  const serie30d: PontoDaSerie[] = [];
  const base = new Date(`${hoje}T12:00:00Z`);
  for (let i = 29; i >= 0; i--) serie30d.push(vazio(dia(new Date(base.getTime() - i * 86_400_000))));
  const primeiroDia30 = serie30d[0]?.chave ?? hoje;

  // 12 meses terminando no mês atual.
  const serie12m: PontoDaSerie[] = [];
  const [ano, mes] = mesAtual.split("-").map(Number) as [number, number];
  for (let i = 11; i >= 0; i--) {
    const total = ano * 12 + (mes - 1) - i;
    serie12m.push(vazio(`${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`));
  }

  const porDia = new Map(serie30d.map((p) => [p.chave, p]));
  const porMes = new Map(serie12m.map((p) => [p.chave, p]));
  const canais = new Map<string, number>();

  const r: ResumoDaHome = {
    totalLeads: leads.length,
    leadsHoje: 0,
    leadsMes: 0,
    vendasMes: 0,
    receitaMesCents: 0,
    abertos: 0,
    totalGanhos: 0,
    taxaConversao: 0,
    serie30d,
    serie12m,
    canais30d: [],
  };

  for (const l of leads) {
    const criado = dia(new Date(l.created_at));
    if (criado === hoje) r.leadsHoje++;
    if (criado.startsWith(mesAtual)) r.leadsMes++;
    const pd = porDia.get(criado);
    if (pd) pd.leads++;
    const pm = porMes.get(criado.slice(0, 7));
    if (pm) pm.leads++;
    if (criado >= primeiroDia30) {
      const origem = l.source?.trim().toLowerCase() || "outros";
      canais.set(origem, (canais.get(origem) ?? 0) + 1);
    }

    if (l.status === "open") r.abertos++;
    if (l.status !== "won") continue;

    r.totalGanhos++;
    const fechado = dia(new Date(l.closed_at ?? l.updated_at));
    const valor = l.value_cents ?? 0;
    if (fechado.startsWith(mesAtual)) {
      r.vendasMes++;
      r.receitaMesCents += valor;
    }
    const fd = porDia.get(fechado);
    if (fd) {
      fd.vendas++;
      fd.receitaCents += valor;
    }
    const fm = porMes.get(fechado.slice(0, 7));
    if (fm) {
      fm.vendas++;
      fm.receitaCents += valor;
    }
  }

  r.taxaConversao = r.totalLeads ? r.totalGanhos / r.totalLeads : 0;
  r.canais30d = [...canais.entries()]
    .map(([source, total]) => ({ source, total }))
    .sort((a, b) => b.total - a.total || a.source.localeCompare(b.source));
  return r;
}
