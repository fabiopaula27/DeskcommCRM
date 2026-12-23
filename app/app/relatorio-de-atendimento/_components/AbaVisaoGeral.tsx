"use client";

import { useT } from "@/hooks/i18n/useT";

import { Bloco, GraficoDeDuasLinhas, MapaPorHora, Rosca } from "@/app/app/relatorios/_components/blocos/Blocos";
import { CORES } from "@/app/app/relatorios/_components/blocos/formato";

import { EstadoDoBloco } from "./Estados";
import { Kpi } from "./Kpi";
import { rotuloDoCanal } from "./nomes";
import { QualidadeDoAtendimento } from "./QualidadeDoAtendimento";
import type { FiltrosAtendimento, RespostaVisaoGeral } from "./tipos";
import { useAtendimentoV2 } from "./useAtendimentoV2";

export function AbaVisaoGeral({ filtros }: { filtros: FiltrosAtendimento }) {
  const t = useT();
  const { data, isLoading, isError } = useAtendimentoV2<RespostaVisaoGeral>(
    "visao-geral",
    filtros,
  );
  const indisponivel = !!data?.meta.indisponivel || (!!data && !data.data);
  if (isLoading || isError || indisponivel || !data?.data) {
    return <EstadoDoBloco isLoading={isLoading} isError={isError} indisponivel={indisponivel || (!isLoading && !isError)} />;
  }
  const a = data.data.atual;
  const p = data.data.anterior;
  const horas = Array.from({ length: 24 }, (_, hora) => ({
    hora,
    total: a.por_hora.find((h) => h.hora === hora)?.recebidas ?? 0,
  }));

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi rotulo={t("Conversas únicas")} valor={a.conversas_unicas} anterior={p?.conversas_unicas}
          definicao={t("Conversas diferentes com atividade no período, cada uma contada uma vez. Grupos ficam de fora.")} />
        <Kpi rotulo={t("Recebidas")} valor={a.recebidas} anterior={p?.recebidas}
          definicao={t("Atendimentos que chegaram no período.")} />
        <Kpi rotulo={t("Concluídas")} valor={a.concluidas} anterior={p?.concluidas}
          definicao={t("Atendimentos encerrados no período.")} />
        <Kpi rotulo={t("Pendentes agora")} valor={a.pendentes_agora} semComparacao
          definicao={t("Conversas abertas neste momento, esperando ou em atendimento.")} />
        <Kpi rotulo={t("1ª resposta humana (média)")} valor={a.primeira_resposta_media_s} anterior={p?.primeira_resposta_media_s}
          formato="duracao" menorEMelhor
          definicao={t("Tempo entre a chegada do cliente e a primeira mensagem enviada por uma pessoa da equipe. Respostas da IA e automações não contam.")} />
        <Kpi rotulo={t("1ª resposta humana (mediana)")} valor={a.primeira_resposta_mediana_s} anterior={p?.primeira_resposta_mediana_s}
          formato="duracao" menorEMelhor
          definicao={t("Metade dos atendimentos teve a primeira resposta humana em até este tempo.")} />
        <Kpi rotulo={t("Taxa de conclusão")} valor={a.taxa_conclusao} anterior={p?.taxa_conclusao} formato="pct"
          definicao={t("Concluídas divididas pelas recebidas no período.")} />
        <Kpi rotulo={t("Taxa de transferência")} valor={a.taxa_transferencia} anterior={p?.taxa_transferencia} formato="pct" menorEMelhor
          definicao={t("Transferências entre atendentes divididas pelas conversas únicas.")} />
      </div>

      <QualidadeDoAtendimento
        atual={a.avaliacao}
        anterior={p?.avaliacao}
        agenteAtivo={data.data.agente_atendimento_ativo === true}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Bloco titulo={t("Por dia")} className="lg:col-span-2">
          <GraficoDeDuasLinhas
            serie={a.por_dia}
            a={{ chave: "recebidas", rotulo: t("Recebidas"), cor: CORES[0] ?? "var(--color-accent)" }}
            b={{ chave: "concluidas", rotulo: t("Concluídas"), cor: CORES[2] ?? "var(--color-success)" }}
          />
        </Bloco>
        <Bloco titulo={t("Por canal")}>
          <Rosca
            rotuloDoCentro={t("Recebidas")}
            itens={a.por_canal.map((c) => ({ rotulo: rotuloDoCanal(c.canal, t), total: c.recebidas }))}
          />
        </Bloco>
      </div>

      <Bloco titulo={t("Por hora")} descricao={t("Hora de chegada dos atendimentos, no fuso da empresa.")}>
        <MapaPorHora titulo={t("Recebidas por hora")} horas={horas} />
      </Bloco>
    </div>
  );
}
