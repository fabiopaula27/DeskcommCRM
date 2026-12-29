"use client";
/**
 * "Reenviar não enviados" do Histórico de envios: reenvia, pelo mesmo caminho
 * do reenvio por linha, as linhas da lista FILTRADA que tentaram sair e não
 * saíram. A prévia ("X eventos serão reenviados") só é lida quando a pessoa
 * abre a confirmação — a tela do Histórico não paga essa consulta a cada visita.
 * O mesmo clique envia o negócio que NASCEU numa etapa com regra e nunca teve
 * linha (`nunca_enviados`, `lib/conversoes/nascimentos-nao-enviados.ts`).
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

const ROTA = "/api/v1/conversions/retry-bulk";

interface Resultado {
  elegiveis: number;
  no_minimo: boolean;
  a_reenviar: number;
  agendados: number;
  recusados?: number;
  falhas?: number;
  nunca_enviados?: number;
  nunca_enviados_a_enviar?: number;
  nunca_enviados_agendados?: number;
  fora_do_prazo?: number;
}

async function pedir(filtros: Record<string, string>, confirmar: boolean): Promise<Response> {
  return fetch(ROTA, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filtros, confirmar }),
  });
}

export function ReenviarEmLote({ filtros, idioma }: { filtros: Record<string, string>; idioma: Idioma }) {
  const [previa, setPrevia] = useState<Resultado | null>(null);
  const [aberto, setAberto] = useState(false);
  const [pendente, iniciar] = useTransition();
  const router = useRouter();
  const t = (texto: string) => traduzir(texto, idioma);

  const abrir = () =>
    iniciar(async () => {
      try {
        const resposta = await pedir(filtros, false);
        if (!resposta.ok) throw new Error();
        setPrevia(((await resposta.json()) as { data: Resultado }).data);
        setAberto(true);
      } catch {
        toast.error(t("Não foi possível contar os envios a reenviar. Tente de novo."));
      }
    });

  const confirmar = () =>
    iniciar(async () => {
      try {
        const resposta = await pedir(filtros, true);
        if (resposta.status === 429) {
          toast.error(t("Muitos reenvios em lote nesta hora. Espere um pouco e tente de novo."));
          return;
        }
        if (!resposta.ok) throw new Error();
        const r = ((await resposta.json()) as { data: Resultado }).data;
        const recusados = (r.recusados ?? 0) + (r.falhas ?? 0);
        const nascimentos = r.nunca_enviados_agendados ?? 0;
        toast.success(
          `${r.agendados - nascimentos} ${t("reenvio(s) agendado(s).")}` +
            (nascimentos > 0 ? ` ${nascimentos} ${t("nascimento(s) agendado(s).")}` : "") +
            (recusados > 0 ? ` ${recusados} ${t("recusado(s) pelo banco (já enviados ou em processamento).")}` : "") +
            ` ${t("Acompanhe o resultado nesta tela.")}`,
        );
        setAberto(false);
        router.refresh();
      } catch {
        toast.error(t("Não foi possível reenviar. Confira sua sessão e tente novamente."));
      }
    });

  if (!aberto || !previa)
    return (
      <Button variant="outline" size="sm" disabled={pendente} onClick={abrir} data-testid="reenviar-em-lote">
        {t(pendente ? "Contando..." : "Reenviar não enviados")}
      </Button>
    );

  const nascimentos = previa.nunca_enviados_a_enviar ?? 0;
  const total = previa.a_reenviar + nascimentos;
  const foraDoPrazo = previa.fora_do_prazo ?? 0;
  return (
    <div
      role="alertdialog"
      aria-label={t("Reenviar não enviados")}
      className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm"
    >
      <span data-testid="reenvio-em-lote-previa">
        {total === 0 ? (
          <>
            {t("Nada a reenviar com estes filtros.")}
            {foraDoPrazo > 0 && (
              <>
                {" "}
                {foraDoPrazo} {t("negócio(s) fora do prazo da plataforma (Meta 7 dias, Google 90) não serão enviados.")}
              </>
            )}
          </>
        ) : (
          <>
            {previa.a_reenviar > 0 && (
              <>
                {previa.a_reenviar}{" "}
                {t(previa.a_reenviar === 1 ? "evento será reenviado." : "eventos serão reenviados.")}
              </>
            )}
            {(previa.elegiveis > previa.a_reenviar || previa.no_minimo) && (
              <>
                {" "}
                {t(previa.no_minimo ? "Elegíveis: pelo menos" : "Elegíveis:")} {previa.elegiveis}.{" "}
                {t("O resto fica para o próximo clique.")}
              </>
            )}
            {nascimentos > 0 && (
              <>
                {" "}
                {nascimentos} {t("negócio(s) nascido(s) em etapa com regra nunca foram enviados e irão agora.")}
              </>
            )}
            {foraDoPrazo > 0 && (
              <>
                {" "}
                {foraDoPrazo} {t("negócio(s) fora do prazo da plataforma (Meta 7 dias, Google 90) não serão enviados.")}
              </>
            )}
          </>
        )}
      </span>
      {total > 0 && (
        <Button size="sm" disabled={pendente} onClick={confirmar}>
          {t(pendente ? "Agendando..." : "Confirmar")}
        </Button>
      )}
      <Button size="sm" variant="ghost" disabled={pendente} onClick={() => setAberto(false)}>
        {t(total > 0 ? "Cancelar" : "Fechar")}
      </Button>
    </div>
  );
}
