"use client";

import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";

import { EstadoDoBloco } from "./Estados";
import { formatarValor } from "./Kpi";
import { rotuloDoCanal } from "./nomes";
import type { FiltrosAtendimento, LinhaCanal } from "./tipos";
import { useAtendimentoV2 } from "./useAtendimentoV2";

export function AbaCanais({ filtros }: { filtros: FiltrosAtendimento }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const { data, isLoading, isError } = useAtendimentoV2<LinhaCanal[]>("canais", filtros);
  const indisponivel = !!data?.meta.indisponivel || (!!data && !data.data);
  if (isLoading || isError || indisponivel || !data?.data) {
    return <EstadoDoBloco isLoading={isLoading} isError={isError} indisponivel={indisponivel || (!isLoading && !isError)} />;
  }
  if (data.data.length === 0) {
    return <p className="rounded-lg border border-border bg-surface p-6 text-center text-sm text-text-muted">{t("Nenhum atendimento no período escolhido.")}</p>;
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {data.data.map((c) => (
        <section key={c.canal} className="rounded-lg border border-border bg-surface p-5 shadow-xs">
          <h2 className="text-base font-semibold tracking-tight text-text">{rotuloDoCanal(c.canal, t)}</h2>
          <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
            {[
              [t("Conversas únicas"), formatarValor(c.conversas_unicas, "numero", idioma)],
              [t("Recebidas"), formatarValor(c.recebidas, "numero", idioma)],
              [t("Concluídas"), formatarValor(c.concluidas, "numero", idioma)],
              [t("Pendentes agora"), formatarValor(c.pendentes_agora, "numero", idioma)],
              [t("1ª resposta (média)"), formatarValor(c.primeira_resposta_media_s, "duracao", idioma)],
              [t("1ª resposta (mediana)"), formatarValor(c.primeira_resposta_mediana_s, "duracao", idioma)],
            ].map(([rotulo, valor]) => (
              <div key={rotulo}>
                <dt className="text-[11px] text-text-muted">{rotulo}</dt>
                <dd className="font-semibold tabular-nums text-text">{valor}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
