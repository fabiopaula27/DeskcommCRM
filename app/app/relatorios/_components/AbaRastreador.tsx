"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { useT } from "@/hooks/i18n/useT";
import { useRelatorio, type Indisponivel } from "@/hooks/relatorios/useRelatorio";
import { rotuloDoMotivo, type DadosDoRastreador, type Plataforma, type ResumoDaPlataforma, type TipoDeConversao } from "@/lib/relatorios/rastreador";

import { DicaDoIndicador } from "@/app/app/relatorio-de-atendimento/_components/Kpi";

import { AvisoDaAba, Bloco, Carregando, Numero, Vazio } from "./blocos/Blocos";
import { formatarMoeda, formatarNumero, formatarPct, rotuloDoDia } from "./blocos/formato";
import type { FiltrosDoRelatorio } from "./RelatoriosClient";

const COR: Record<Plataforma | "sem", string> = {
  meta_ads: "#1d4ed8",
  google_ads: "#16a34a",
  sem: "var(--color-text-subtle)",
};

/** O motivo do livro-razão, em palavras de quem opera. */
const MOTIVO: Record<string, string> = {
  sem_valor: "Negócio ganho sem valor",
  sem_telefone: "Contato sem telefone",
  telefone_desligado: "Envio de telefone desligado",
  sem_conexao: "Plataforma não conectada",
  credencial_incompleta: "Conexão incompleta",
  recusado_pela_plataforma: "Recusado pela plataforma",
  nova_tentativa_agendada: "Nova tentativa agendada",
  aguardando_processamento: "Aguardando a plataforma processar",
  processamento_demorado: "Plataforma não confirmou em 24h",
  evento_de_teste: "Enviado em modo de teste",
};

/** O que cada número conta, numa frase (o círculo (i)). */
export const DEFINICAO: Record<string, string> = {
  Leads: "Contatos que chegaram no período, com ou sem rastreio de anúncio.",
  "Com rastreio": "Contatos do período que chegaram com a marca de um anúncio da Meta ou do Google.",
  "Sem rastreio": "Contatos do período sem marca de anúncio: vieram de outro canal ou a origem se perdeu.",
  Vendas: "Negócios ganhos no período; a plataforma é a da origem real do contato.",
  "Taxa de conversão": "Vendas do período divididas pelos leads do período.",
  "Leads do anúncio": "Contatos do período que chegaram rastreados por esta plataforma.",
  "Cliques capturados na página": "Cliques em anúncio da Meta registrados pela sua página no período.",
  "Cliques capturados (gclid)": "Cliques em anúncio do Google (gclid) registrados pela sua página no período.",
  Receita: "Soma do valor dos negócios ganhos no período vindos desta plataforma.",
  Enviados: "Eventos aceitos pela plataforma no período; um lead pode gerar mais de um.",
  Pendentes: "Eventos ainda em processamento ou aguardando a confirmação da plataforma.",
  Pulados: "Eventos que o sistema não enviou por um motivo do lead, como falta de identificador do anúncio.",
  Recusados: "Eventos que a plataforma recusou; o motivo está no Histórico de envios.",
  "Enviados por tipo de conversão": "Eventos aceitos no período, separados pelo momento do funil que os gerou.",
  "Por que não foi enviado": "Eventos do período que não saíram, agrupados pelo motivo gravado.",
  "Vendas de outras origens enviadas à Meta": "Vendas de contatos que não vieram da Meta e mesmo assim foram enviadas a ela.",
  "Vendas sem clique enviadas pelo telefone": "Vendas enviadas ao Google pelo telefone do contato, sem clique capturado.",
};

/** Título de seção com o (i); `texto` e `definicao` já vêm traduzidos. */
function Titulo({ texto, definicao }: { texto: string; definicao?: string }) {
  return (
    <h3 className="mt-4 mb-1 flex items-center gap-1 text-xs font-semibold text-text">
      {texto}
      {definicao ? <DicaDoIndicador definicao={definicao} rotulo={texto} /> : null}
    </h3>
  );
}

function LinhaDoResumo({ rotulo, valor, definicao }: { rotulo: string; valor: string; definicao?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border py-2 text-sm last:border-b-0">
      <span className="flex items-center gap-1 text-text-muted">
        {rotulo}
        {definicao ? <DicaDoIndicador definicao={definicao} rotulo={rotulo} /> : null}
      </span>
      <span className="font-semibold tabular-nums text-text">{valor}</span>
    </div>
  );
}

function ColunaDaPlataforma({
  nome,
  plataforma,
  cor,
  p,
  rotuloDosCliques,
  rotuloDoExtra,
  moeda,
  tipos,
}: {
  nome: string;
  plataforma: Plataforma;
  cor: string;
  p: ResumoDaPlataforma;
  rotuloDosCliques: string;
  rotuloDoExtra: string;
  moeda: string;
  tipos: TipoDeConversao[];
}) {
  const t = useT();
  const def = (k: string) => (DEFINICAO[k] ? t(DEFINICAO[k]) : undefined);
  const extra = t(rotuloDoExtra);
  const maior = Math.max(1, ...tipos.map((x) => x.total));
  return (
    <Bloco titulo={nome} descricao={t("Leads que chegaram rastreados por esta plataforma e o que foi enviado a ela.")}>
      <div className="mb-3 h-1 w-12 rounded-full" style={{ background: cor }} aria-hidden />
      <LinhaDoResumo rotulo={t("Leads do anúncio")} valor={formatarNumero(p.leads)} definicao={def("Leads do anúncio")} />
      <LinhaDoResumo rotulo={t(rotuloDosCliques)} valor={formatarNumero(p.cliques)} definicao={def(rotuloDosCliques)} />
      <LinhaDoResumo rotulo={t("Vendas")} valor={formatarNumero(p.vendas)} definicao={def("Vendas")} />
      <LinhaDoResumo rotulo={t("Receita")} valor={formatarMoeda(p.receita_cents, moeda)} definicao={def("Receita")} />
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Numero rotulo={t("Enviados")} valor={formatarNumero(p.enviados)} definicao={def("Enviados")} tom="sucesso" />
        <Numero rotulo={t("Pendentes")} valor={formatarNumero(p.pendentes)} definicao={def("Pendentes")} tom="alerta" />
        <Numero rotulo={t("Pulados")} valor={formatarNumero(p.pulados)} definicao={def("Pulados")} />
        <Numero rotulo={t("Recusados")} valor={formatarNumero(p.recusados)} definicao={def("Recusados")} />
      </div>
      <p className="mt-2 flex items-center gap-1 text-xs text-text-muted">
        {extra}: {formatarNumero(p.extras)}
        {def(rotuloDoExtra) ? <DicaDoIndicador definicao={def(rotuloDoExtra)!} rotulo={extra} /> : null}
      </p>
      <Titulo texto={t("Enviados por tipo de conversão")} definicao={def("Enviados por tipo de conversão")} />
      {tipos.length === 0 ? (
        <p className="text-xs text-text-muted">{t("Nenhum envio no período.")}</p>
      ) : (
        <ul className="grid gap-2 text-xs" data-testid={`tipos-${plataforma}`}>
          {tipos.map((x) => (
            <li key={x.evento}>
              <div className="flex justify-between gap-3">
                <span className="text-text-muted">{x.rotulo}</span>
                <span className="font-bold tabular-nums text-text">{formatarNumero(x.total)}</span>
              </div>
              <div className="mt-1 h-1.5 w-full rounded-full bg-border" aria-hidden>
                <div
                  data-testid="barra-tipo"
                  className="h-1.5 rounded-full"
                  style={{ width: `${(x.total / maior) * 100}%`, background: cor }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <Titulo texto={t("Por que não foi enviado")} definicao={def("Por que não foi enviado")} />
      {p.motivos.length === 0 ? (
        <p className="text-xs text-text-muted">{t("Nenhuma pendência no período.")}</p>
      ) : (
        <ul className="text-xs">
          {p.motivos.map((m) => (
            <li key={m.motivo} className="flex justify-between py-0.5">
              <span className="text-text-muted">{t(rotuloDoMotivo(m.motivo) ?? MOTIVO[m.motivo] ?? m.motivo)}</span>
              <span className="tabular-nums text-text">{formatarNumero(m.total)}</span>
            </li>
          ))}
        </ul>
      )}
    </Bloco>
  );
}

export function AbaRastreador({ filtros, moeda }: { filtros: FiltrosDoRelatorio; moeda: string }) {
  const t = useT();
  const { data, isLoading, isError } = useRelatorio<DadosDoRastreador>("rastreador", { ...filtros });

  if (isLoading) return <Carregando />;
  if (isError || !data) return <AvisoDaAba texto={t("Não consegui carregar o relatório agora. Tente de novo em instantes.")} />;
  const d = data.data as DadosDoRastreador | Indisponivel;
  if (!d.disponivel) return <AvisoDaAba texto={d.motivo} />;

  const def = (k: string) => (DEFINICAO[k] ? t(DEFINICAO[k]) : undefined);
  const temLead = d.por_dia.some((p) => p.meta + p.google + p.sem > 0);

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Numero rotulo={t("Leads")} valor={formatarNumero(d.leads)} definicao={def("Leads")} tom="destaque" />
        <Numero rotulo={t("Com rastreio")} valor={formatarNumero(d.com_rastreio)} definicao={def("Com rastreio")} tom="sucesso" />
        <Numero rotulo={t("Sem rastreio")} valor={formatarNumero(d.sem_rastreio)} definicao={def("Sem rastreio")} tom="alerta" />
        <Numero rotulo={t("Vendas")} valor={formatarNumero(d.vendas)} definicao={def("Vendas")} />
        <Numero rotulo={t("Taxa de conversão")} valor={formatarPct(d.taxa)} definicao={def("Taxa de conversão")} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ColunaDaPlataforma
          nome="Meta"
          plataforma="meta_ads"
          tipos={d.tipos.meta_ads}
          cor={COR.meta_ads}
          p={d.plataformas.meta_ads}
          rotuloDosCliques="Cliques capturados na página"
          rotuloDoExtra="Vendas de outras origens enviadas à Meta"
          moeda={moeda}
        />
        <ColunaDaPlataforma
          nome="Google"
          plataforma="google_ads"
          tipos={d.tipos.google_ads}
          cor={COR.google_ads}
          p={d.plataformas.google_ads}
          rotuloDosCliques="Cliques capturados (gclid)"
          rotuloDoExtra="Vendas sem clique enviadas pelo telefone"
          moeda={moeda}
        />
      </div>

      <Bloco titulo={t("Leads por dia")} descricao={t("Meta, Google e sem rastreio, pelo dia em que o contato chegou.")}>
        {!temLead ? (
          <Vazio texto={t("Nenhum lead no período.")} />
        ) : (
          <div style={{ height: 260 }} className="w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.por_dia} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                <CartesianGrid vertical={false} stroke="var(--color-border)" />
                <XAxis
                  dataKey="dia"
                  tickFormatter={(v: string) => rotuloDoDia(v)}
                  tick={{ fontSize: 11, fill: "var(--color-text-subtle)" }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={16}
                />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--color-text-subtle)" }} tickLine={false} axisLine={false} />
                <Tooltip
                  labelFormatter={(v) => rotuloDoDia(String(v))}
                  contentStyle={{ borderRadius: 8, border: "1px solid var(--color-border)", fontSize: 12 }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="meta" name="Meta" stackId="a" fill={COR.meta_ads} />
                <Bar dataKey="google" name="Google" stackId="a" fill={COR.google_ads} />
                <Bar dataKey="sem" name={t("Sem rastreio")} stackId="a" fill={COR.sem} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Bloco>
    </div>
  );
}
