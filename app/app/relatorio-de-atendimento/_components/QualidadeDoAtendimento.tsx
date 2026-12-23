"use client";

import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";

import { formatarNumero } from "@/app/app/relatorios/_components/blocos/formato";

import { Estrelas } from "./Estrelas";
import type { Avaliacao } from "./tipos";

/** Página do agente de atendimento (catálogo: "Agente do sistema"). */
export const HREF_AGENTES_DO_SISTEMA = "/app/ai/system-agents";

/**
 * Cartão "Qualidade do atendimento". Sem `avaliacao` (banco antigo) vale como 0 avaliadas;
 * com avaliações, as estrelas vencem; o aviso só aparece com agente desligado e 0 avaliações.
 */
export function QualidadeDoAtendimento({
  atual,
  anterior,
  agenteAtivo,
}: {
  atual?: Avaliacao;
  anterior?: Avaliacao;
  /** undefined = resposta antiga, não se sabe: nunca mostra o aviso. */
  agenteAtivo?: boolean;
}) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const avaliadas = atual?.avaliadas ?? 0;
  const estrelas = atual?.estrelas ?? null;
  const notaAtual = atual?.nota_media ?? null;
  const notaAnterior = anterior && anterior.avaliadas > 0 ? anterior.nota_media : null;

  let corpo: React.ReactNode;
  if (avaliadas > 0 && estrelas !== null) {
    corpo = null;
  } else if (agenteAtivo === false) {
    corpo = (
      <p className="mt-2 text-sm text-text-muted" data-testid="qualidade-sem-agente">
        {t("Nenhum agente de atendimento ativo — as estrelas aparecem quando um agente avaliar as conversas")}{" "}
        <Link href={HREF_AGENTES_DO_SISTEMA} className="font-medium text-accent underline-offset-2 hover:underline">
          {t("Ativar nos agentes do sistema")}
        </Link>
      </p>
    );
  } else {
    corpo = <p className="mt-2 text-sm text-text-muted">{t("Ainda sem avaliações neste período")}</p>;
  }
  if (corpo === null && estrelas !== null) {
    // Variação pela nota (0–100 → 0–5), não pelas estrelas já arredondadas.
    const delta =
      notaAtual === null || notaAnterior === null ? null : Math.round(((notaAtual - notaAnterior) / 20) * 10) / 10;
    const abs = delta === null ? 0 : Math.abs(delta);
    corpo = (
      <>
        <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-2xl font-semibold tabular-nums tracking-tight text-text">{formatarNumero(estrelas, idioma)}</span>
          <Estrelas valor={estrelas} tamanho="lg" />
          <span className="text-xs text-text-muted tabular-nums">
            {avaliadas === 1
              ? t("1 conversa avaliada")
              : t("{n} conversas avaliadas").replace("{n}", formatarNumero(avaliadas, idioma))}
          </span>
        </div>
        <p className="mt-1.5 text-xs tabular-nums" data-testid="variacao-qualidade">
          {delta === null ? (
            <span className="text-text-subtle">{t("Sem base de comparação")}</span>
          ) : delta === 0 ? (
            <span className="text-text-muted">{t("Igual ao período anterior")}</span>
          ) : (
            <span className={delta > 0 ? "text-success-fg" : "text-error-fg"} data-sentido={delta > 0 ? "melhora" : "piora"}>
              {delta > 0 ? "▲" : "▼"}{" "}
              {(abs < 2 ? t("{n} estrela") : t("{n} estrelas")).replace("{n}", formatarNumero(abs, idioma))}{" "}
              <span className="text-text-muted">{delta > 0 ? t("melhor que o período anterior") : t("pior que o período anterior")}</span>
            </span>
          )}
        </p>
      </>
    );
  }

  return (
    <section
      aria-label={t("Qualidade do atendimento")}
      className="rounded-lg border border-border bg-surface p-4 shadow-xs break-inside-avoid"
    >
      <p className="text-xs font-medium text-text-muted">{t("Qualidade do atendimento")}</p>
      {corpo}
    </section>
  );
}
