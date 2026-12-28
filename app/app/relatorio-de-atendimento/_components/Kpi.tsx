"use client";

import { Info } from "lucide-react";
import { useState } from "react";

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";

import { formatarDuracao, formatarNumero, formatarPct } from "@/app/app/relatorios/_components/blocos/formato";

export type FormatoDoKpi = "numero" | "pct" | "duracao";

export function formatarValor(v: number | null | undefined, formato: FormatoDoKpi, idioma: string): string {
  if (v === null || v === undefined) return "—";
  if (formato === "pct") return formatarPct(v, idioma);
  if (formato === "duracao") return formatarDuracao(v);
  return formatarNumero(v, idioma);
}

/**
 * Variação contra o período anterior; `melhora` já considera se menor é melhor.
 * Em `pontos`, a variação é a diferença em pontos percentuais (taxa 50% → 55% = 5 p.p.),
 * não o % relativo de um %.
 */
export function variacaoDoKpi(
  atual: number | null | undefined,
  anterior: number | null | undefined,
  menorEMelhor = false,
  pontos = false,
): { tipo: "sem_base" } | { tipo: "igual" } | { tipo: "mudou"; delta: number; sobe: boolean; melhora: boolean } {
  if (atual === null || atual === undefined || anterior === null || anterior === undefined) return { tipo: "sem_base" };
  if (!pontos && anterior === 0) return { tipo: "sem_base" };
  if (atual === anterior) return { tipo: "igual" };
  const sobe = atual > anterior;
  const delta = pontos ? (atual - anterior) * 100 : ((atual - anterior) / anterior) * 100;
  return { tipo: "mudou", delta, sobe, melhora: menorEMelhor ? !sobe : sobe };
}

/**
 * O círculo (i) com a definição de um número, numa frase. Abre no hover e no
 * foco do teclado; o toque alterna. Reusado pelo Rastreador e pelo Diagnóstico
 * de Conversões: um padrão só para "o que é este número?".
 */
export function DicaDoIndicador({ definicao, rotulo }: { definicao: string; rotulo?: string }) {
  const t = useT();
  const [aberto, setAberto] = useState(false);
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip open={aberto} onOpenChange={setAberto}>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={rotulo ? `${t("O que é este indicador?")} ${rotulo}` : t("O que é este indicador?")}
            onClick={(e) => {
              e.preventDefault();
              setAberto((a) => !a);
            }}
            className="rounded text-text-subtle hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Info className="size-3.5" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs">
          {definicao}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function Kpi({
  rotulo,
  valor,
  anterior,
  formato = "numero",
  menorEMelhor = false,
  definicao,
  semComparacao = false,
}: {
  rotulo: string;
  valor: number | null | undefined;
  anterior?: number | null;
  formato?: FormatoDoKpi;
  menorEMelhor?: boolean;
  definicao: string;
  /** Indicador de agora (ex.: pendentes): não compara com o período anterior. */
  semComparacao?: boolean;
}) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const v = variacaoDoKpi(valor, anterior, menorEMelhor, formato === "pct");
  return (
    <div className="rounded-lg border border-border bg-surface p-4 shadow-xs break-inside-avoid">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-text-muted">{rotulo}</p>
        <DicaDoIndicador definicao={definicao} />
      </div>
      <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-text">
        {formatarValor(valor, formato, idioma)}
      </p>
      {semComparacao ? (
        <p className="mt-1.5 text-xs text-text-subtle">{t("Agora")}</p>
      ) : (
        <p className="mt-1.5 text-xs tabular-nums" data-testid="variacao">
          {v.tipo === "sem_base" ? (
            <span className="text-text-subtle">{t("Sem base de comparação")}</span>
          ) : v.tipo === "igual" ? (
            <span className="text-text-muted">{t("Igual ao período anterior")}</span>
          ) : (
            <span
              className={v.melhora ? "text-success-fg" : "text-error-fg"}
              data-sentido={v.melhora ? "melhora" : "piora"}
            >
              {v.sobe ? "▲" : "▼"} {formatarNumero(Math.round(Math.abs(v.delta) * 10) / 10, idioma)}
              {formato === "pct" ? ` ${t("p.p.")}` : "%"}{" "}
              <span className="text-text-muted">{v.melhora ? t("melhor que o período anterior") : t("pior que o período anterior")}</span>
            </span>
          )}
        </p>
      )}
    </div>
  );
}
