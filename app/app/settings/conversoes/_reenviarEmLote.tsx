"use client";
/**
 * "Reenviar não enviados" do Histórico de envios: reenvia, pelo mesmo caminho
 * do reenvio por linha, as linhas da lista FILTRADA que tentaram sair e não
 * saíram. Mostra antes quantos eventos serão reenviados e pede confirmação.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export function ReenviarEmLote({
  filtros,
  aReenviar,
  elegiveis,
  idioma,
}: {
  filtros: Record<string, string>;
  aReenviar: number;
  elegiveis: number;
  idioma: Idioma;
}) {
  const [confirmando, setConfirmando] = useState(false);
  const [pendente, iniciar] = useTransition();
  const router = useRouter();
  const t = (texto: string) => traduzir(texto, idioma);

  if (!confirmando)
    return (
      <Button variant="outline" size="sm" onClick={() => setConfirmando(true)} data-testid="reenviar-em-lote">
        {t("Reenviar não enviados")}
      </Button>
    );

  return (
    <div
      role="alertdialog"
      aria-label={t("Reenviar não enviados")}
      className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm"
    >
      <span data-testid="reenvio-em-lote-previa">
        {aReenviar} {t(aReenviar === 1 ? "evento será reenviado." : "eventos serão reenviados.")}
        {elegiveis > aReenviar && (
          <>
            {" "}
            {t("Restam")} {elegiveis - aReenviar} {t("para o próximo clique.")}
          </>
        )}
      </span>
      <Button
        size="sm"
        disabled={pendente}
        onClick={() =>
          iniciar(async () => {
            try {
              const resposta = await fetch("/api/v1/conversions/retry-bulk", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ filtros, confirmar: true }),
              });
              if (resposta.status === 429) {
                toast.error(t("Muitos reenvios em lote nesta hora. Espere um pouco e tente de novo."));
                return;
              }
              if (!resposta.ok) throw new Error();
              const corpo = (await resposta.json()) as { data?: { agendados?: number } };
              toast.success(
                `${corpo.data?.agendados ?? 0} ${t("reenvio(s) agendado(s). Acompanhe o resultado nesta tela.")}`,
              );
              setConfirmando(false);
              router.refresh();
            } catch {
              toast.error(t("Não foi possível reenviar. Confira sua sessão e tente novamente."));
            }
          })
        }
      >
        {t(pendente ? "Agendando..." : "Confirmar")}
      </Button>
      <Button size="sm" variant="ghost" disabled={pendente} onClick={() => setConfirmando(false)}>
        {t("Cancelar")}
      </Button>
    </div>
  );
}
