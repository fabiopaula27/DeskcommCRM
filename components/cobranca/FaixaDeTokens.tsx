"use client";

import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import type { FaixaDeTokens as Faixa } from "@/lib/cobranca/faixa-de-tokens";

/**
 * A faixa de tokens de IA (spec planos em tokens, decisão 7). O botão leva à
 * tela de Plano e cobrança, que é só de admin: o manager vê o aviso e a
 * orientação de falar com quem administra, sem um botão que terminaria em 403.
 */
export function FaixaDeTokens({ faixa }: { faixa: NonNullable<Faixa> }) {
  const t = useT();
  const esgotou = faixa.limiar === 100;
  const estilo = esgotou ? "border-error-fg/30 bg-error-bg text-error-fg" : "border-warning-fg/30 bg-warning-bg text-warning-fg";
  const texto = esgotou
    ? t("Os tokens de IA do plano acabaram. A IA não responde até o ciclo renovar ou até você comprar mais tokens.")
    : t("Você já usou {pct}% dos tokens de IA do plano neste ciclo.").replace("{pct}", String(faixa.pct));
  return (
    <div role={esgotou ? "alert" : "status"} data-faixa="tokens" className={`flex flex-wrap items-center justify-center gap-3 border-b px-4 py-2 text-sm ${estilo}`}>
      <span>{texto}</span>
      {faixa.administra ? (
        <Link href="/app/settings/billing" className="font-semibold underline">
          {t("Comprar mais tokens")}
        </Link>
      ) : (
        <span>{t("Avise quem administra a empresa para comprar mais tokens.")}</span>
      )}
    </div>
  );
}
