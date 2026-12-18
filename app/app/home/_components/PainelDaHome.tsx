"use client";

import Link from "next/link";
import * as React from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { useT } from "@/hooks/i18n/useT";
import type { PontoDaSerie, ResumoDaHome } from "@/lib/home/resumo";
import { formatCents } from "@/lib/money";
import { CalendarBlank, Kanban, Users } from "@/lib/ui/icons";

type Metrica = "receita" | "vendas" | "leads";
type Janela = "30d" | "12m";

const COR_DOS_CANAIS: Record<string, string> = {
  whatsapp: "var(--color-success)",
  instagram: "#d6447a",
  messenger: "#3b6fd8",
  facebook: "#3b6fd8",
  google: "var(--color-warning)",
  site: "var(--color-info)",
};
const COR_RESERVA = ["var(--color-accent)", "var(--color-info)", "var(--color-warning)", "var(--color-text-subtle)"];

const NOME_DO_CANAL: Record<string, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
  facebook: "Facebook",
  google: "Google",
  site: "Site",
  manual: "Manual",
  outros: "Outros",
};

function rotuloDoMes(chave: string, locale: string): string {
  const [a, m] = chave.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(a, m - 1, 15)).toLocaleDateString(locale, { month: "short", year: "2-digit", timeZone: "UTC" });
}
function rotuloDoDia(chave: string): string {
  const [, m, d] = chave.split("-");
  return `${d}/${m}`;
}

export function PainelDaHome({
  resumo,
  nomeDaPessoa,
  moeda,
  fuso,
  escopo,
  parcial,
  logoDaEmpresa = null,
}: {
  resumo: ResumoDaHome;
  nomeDaPessoa: string;
  moeda: string;
  fuso: string;
  escopo: "empresa" | "meus";
  parcial: boolean;
  /** Logo enviada em Organização (`settings.documentos.logo_url`); sem ela, nada no lugar. */
  logoDaEmpresa?: string | null;
}) {
  const t = useT();
  const locale = "pt-BR";
  const [metrica, setMetrica] = React.useState<Metrica>("receita");
  const [janela, setJanela] = React.useState<Janela>("12m");

  const hoje = new Date().toLocaleDateString(locale, { weekday: "long", day: "2-digit", month: "long", timeZone: fuso });
  const dinheiro = (c: number) => formatCents(c, moeda);
  const pct = (x: number) => `${(x * 100).toLocaleString(locale, { maximumFractionDigits: 1 })}%`;

  const serie: PontoDaSerie[] = janela === "30d" ? resumo.serie30d : resumo.serie12m;
  const rotulo = (k: string) => (janela === "30d" ? rotuloDoDia(k) : rotuloDoMes(k, locale));
  const valorDe = (p: PontoDaSerie) => (metrica === "receita" ? p.receitaCents / 100 : metrica === "vendas" ? p.vendas : p.leads);
  const dados = serie.map((p) => ({ rotulo: rotulo(p.chave), valor: valorDe(p) }));
  const totalDoPeriodo = serie.reduce((s, p) => s + valorDe(p), 0);
  const formatarMetrica = (v: number) => (metrica === "receita" ? dinheiro(Math.round(v * 100)) : v.toLocaleString(locale));

  const totalCanais = resumo.canais30d.reduce((s, c) => s + c.total, 0);
  const corDoCanal = (s: string, i: number) => COR_DOS_CANAIS[s] ?? COR_RESERVA[i % COR_RESERVA.length]!;
  const noFunilPct = resumo.totalLeads ? resumo.abertos / resumo.totalLeads : 0;

  const numeros = [
    {
      rotulo: escopo === "meus" ? t("Meus leads") : t("Total de leads"),
      valor: resumo.totalLeads.toLocaleString(locale),
      nota: `+${resumo.leadsHoje} ${t("hoje")} · +${resumo.leadsMes} ${t("no mês")}`,
    },
    { rotulo: t("Vendas no mês"), valor: resumo.vendasMes.toLocaleString(locale), nota: `${pct(resumo.taxaConversao)} ${t("de conversão")}` },
    { rotulo: t("Receita do mês"), valor: dinheiro(resumo.receitaMesCents), nota: t("Negócios ganhos no mês") },
    { rotulo: t("Em aberto no funil"), valor: resumo.abertos.toLocaleString(locale), nota: t("Oportunidades em andamento") },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 p-4 md:p-6">
      {/* Cabeçalho */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          {logoDaEmpresa ? (
            // eslint-disable-next-line @next/next/no-img-element -- URL pública do storage, sem otimização do next/image
            <img
              src={logoDaEmpresa}
              alt={t("Logo da empresa")}
              className="h-14 w-14 shrink-0 rounded-full border border-border bg-white object-contain p-1.5"
            />
          ) : null}
          <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-medium capitalize text-text-subtle">
            <CalendarBlank size={14} aria-hidden /> {hoje}
          </p>
          <h1 className="mt-1 truncate text-3xl font-semibold tracking-tight text-text md:text-4xl">
            {t("Olá")}, {nomeDaPessoa}
          </h1>
          <p className="mt-1 text-sm text-text-muted">
            {escopo === "meus"
              ? t("Como estão os seus negócios hoje.")
              : t("Como está o comercial da empresa hoje.")}
          </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Link
            href="/app/contacts"
            className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-surface-elevated focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Users size={16} aria-hidden /> {t("Contatos")}
          </Link>
          <Link
            href="/app/kanban"
            className="inline-flex h-9 items-center gap-2 rounded-md bg-accent px-3 text-sm font-medium text-accent-fg hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Kanban size={16} aria-hidden /> {t("Abrir funil")}
          </Link>
        </div>
      </header>

      {parcial && (
        <p role="status" className="rounded-md bg-warning-bg px-3 py-2 text-sm text-warning-fg">
          {t("Base muito grande: os números consideram os 20 mil negócios mais recentes.")}
        </p>
      )}

      {/* Faixa de números — uma régua só, dividida, em vez de quatro cartões iguais */}
      <section
        aria-label={t("Resumo")}
        className="grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-surface lg:grid-cols-4"
      >
        {numeros.map((n, i) => (
          <div
            key={n.rotulo}
            className={`flex flex-col gap-1 p-5 ${i > 0 ? "lg:border-l" : ""} ${i % 2 === 1 ? "border-l lg:border-l" : ""} ${i >= 2 ? "border-t lg:border-t-0" : ""} border-border`}
          >
            <span className="text-sm text-text-muted">{n.rotulo}</span>
            <span className="text-2xl font-semibold tabular-nums text-text md:text-3xl">{n.valor}</span>
            <span className="text-xs text-text-subtle">{n.nota}</span>
          </div>
        ))}
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        {/* Desempenho */}
        <section className="rounded-xl border border-border bg-surface p-5 xl:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-text">{t("Desempenho comercial")}</h2>
              <p className="mt-0.5 text-2xl font-semibold tabular-nums text-text">{formatarMetrica(totalDoPeriodo)}</p>
              <p className="text-xs text-text-subtle">
                {janela === "30d" ? t("Nos últimos 30 dias") : t("Nos últimos 12 meses")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Alternador
                rotulo={t("Métrica")}
                opcoes={[
                  ["receita", t("Receita")],
                  ["vendas", t("Vendas")],
                  ["leads", t("Leads")],
                ]}
                valor={metrica}
                onChange={(v) => setMetrica(v as Metrica)}
              />
              <Alternador
                rotulo={t("Período")}
                opcoes={[
                  ["30d", t("30 dias")],
                  ["12m", t("12 meses")],
                ]}
                valor={janela}
                onChange={(v) => setJanela(v as Janela)}
              />
            </div>
          </div>
          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dados} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="home-area" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--color-accent)" stopOpacity={0.25} />
                    <stop offset="100%" stopColor="var(--color-accent)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="var(--color-border)" />
                <XAxis dataKey="rotulo" tick={{ fontSize: 11, fill: "var(--color-text-subtle)" }} tickLine={false} axisLine={false} minTickGap={16} />
                <YAxis
                  width={metrica === "receita" ? 72 : 36}
                  tick={{ fontSize: 11, fill: "var(--color-text-subtle)" }}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={metrica === "receita"}
                  tickFormatter={(v: number) => (metrica === "receita" ? dinheiro(Math.round(v * 100)) : String(v))}
                />
                <Tooltip
                  formatter={(v) => [formatarMetrica(Number(v)), ""]}
                  separator=""
                  contentStyle={{ background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 8, fontSize: 12 }}
                />
                <Area type="monotone" dataKey="valor" stroke="var(--color-accent)" strokeWidth={2} fill="url(#home-area)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Conversão */}
        <section className="flex flex-col rounded-xl border border-border bg-surface p-5">
          <h2 className="text-base font-semibold text-text">{t("Da base ao fechamento")}</h2>
          <div className="mt-4 rounded-lg bg-accent-soft p-4">
            <p className="text-sm text-text-muted">{t("Taxa de conversão")}</p>
            <p className="text-4xl font-semibold tabular-nums text-text">{pct(resumo.taxaConversao)}</p>
            <p className="text-xs text-text-subtle">{t("Negócios ganhos sobre o total cadastrado")}</p>
          </div>
          <ul className="mt-5 flex flex-col gap-4">
            <Linha rotulo={t("Base cadastrada")} valor={resumo.totalLeads} fracao={resumo.totalLeads ? 1 : 0} nota={`+${resumo.leadsHoje} ${t("hoje")}`} />
            <Linha rotulo={t("Em aberto no funil")} valor={resumo.abertos} fracao={noFunilPct} nota={`${pct(noFunilPct)} ${t("da base")}`} />
            <Linha rotulo={t("Vendas fechadas")} valor={resumo.totalGanhos} fracao={resumo.taxaConversao} nota={`${pct(resumo.taxaConversao)} ${t("de conversão")}`} />
          </ul>
          <Link href="/app/kanban" className="mt-auto pt-5 text-sm font-medium text-accent hover:underline">
            {t("Ver funil completo")}
          </Link>
        </section>

        {/* Leads por mês */}
        <section className="rounded-xl border border-border bg-surface p-5 xl:col-span-2">
          <h2 className="text-base font-semibold text-text">{t("Leads por mês")}</h2>
          <p className="text-xs text-text-subtle">{t("Entrada de leads nos últimos 12 meses")}</p>
          <div className="mt-4 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={resumo.serie12m.map((p) => ({ rotulo: rotuloDoMes(p.chave, locale), leads: p.leads }))}>
                <CartesianGrid vertical={false} stroke="var(--color-border)" />
                <XAxis dataKey="rotulo" tick={{ fontSize: 11, fill: "var(--color-text-subtle)" }} tickLine={false} axisLine={false} />
                <YAxis width={36} allowDecimals={false} tick={{ fontSize: 11, fill: "var(--color-text-subtle)" }} tickLine={false} axisLine={false} />
                <Tooltip
                  cursor={{ fill: "var(--color-surface-elevated)" }}
                  contentStyle={{ background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 8, fontSize: 12 }}
                />
                <Bar dataKey="leads" name={t("Leads")} fill="var(--color-accent)" radius={[4, 4, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Canais */}
        <section className="rounded-xl border border-border bg-surface p-5">
          <h2 className="text-base font-semibold text-text">{t("Canais de aquisição")}</h2>
          <p className="text-xs text-text-subtle">{t("Origem dos leads nos últimos 30 dias")}</p>
          {totalCanais === 0 ? (
            <p className="mt-8 text-sm text-text-muted">{t("Nenhum lead novo nos últimos 30 dias.")}</p>
          ) : (
            <div className="mt-4 flex flex-col items-center gap-4 sm:flex-row xl:flex-col 2xl:flex-row">
              <div className="relative h-40 w-40 shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={resumo.canais30d} dataKey="total" nameKey="source" innerRadius={52} outerRadius={72} paddingAngle={2} stroke="none">
                      {resumo.canais30d.map((c, i) => (
                        <Cell key={c.source} fill={corDoCanal(c.source, i)} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-xs text-text-subtle">{t("Total")}</span>
                  <span className="text-xl font-semibold tabular-nums text-text">{totalCanais}</span>
                </div>
              </div>
              <ul className="flex w-full flex-col gap-2">
                {resumo.canais30d.map((c, i) => (
                  <li key={c.source} className="flex items-center gap-2 text-sm">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: corDoCanal(c.source, i) }} aria-hidden />
                    <span className="flex-1 truncate text-text">{NOME_DO_CANAL[c.source] ?? c.source}</span>
                    <span className="tabular-nums text-text">{c.total}</span>
                    <span className="w-12 text-right text-xs tabular-nums text-text-subtle">{pct(c.total / totalCanais)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Alternador({
  rotulo,
  opcoes,
  valor,
  onChange,
}: {
  rotulo: string;
  opcoes: [string, string][];
  valor: string;
  onChange: (v: string) => void;
}) {
  return (
    <div role="group" aria-label={rotulo} className="inline-flex rounded-md border border-border bg-surface-elevated p-0.5">
      {opcoes.map(([v, r]) => (
        <button
          key={v}
          type="button"
          aria-pressed={valor === v}
          onClick={() => onChange(v)}
          className={`rounded px-2.5 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-ring ${
            valor === v ? "bg-surface text-text shadow-xs" : "text-text-muted hover:text-text"
          }`}
        >
          {r}
        </button>
      ))}
    </div>
  );
}

function Linha({ rotulo, valor, fracao, nota }: { rotulo: string; valor: number; fracao: number; nota: string }) {
  return (
    <li>
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-text">{rotulo}</span>
        <span className="font-semibold tabular-nums text-text">{valor.toLocaleString("pt-BR")}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-elevated">
        <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, Math.max(0, fracao * 100))}%` }} />
      </div>
      <p className="mt-1 text-xs text-text-subtle">{nota}</p>
    </li>
  );
}
