"use client";

import { Star } from "lucide-react";

import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";

import { formatarNumero } from "@/app/app/relatorios/_components/blocos/formato";

/** Arredonda para a meia estrela mais próxima, entre 0 e 5. */
export function meiaEstrela(v: number): number {
  return Math.min(5, Math.max(0, Math.round(v * 2) / 2));
}

/**
 * 0–5 estrelas com meia estrela: a estrela cheia é recortada por cima da vazia.
 * Cor: token `warning` (âmbar), ajustado pelo tema claro e escuro.
 */
export function Estrelas({ valor, tamanho = "sm" }: { valor: number; tamanho?: "sm" | "lg" }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const v = meiaEstrela(valor);
  const classe = tamanho === "lg" ? "size-5" : "size-3.5";
  const rotulo = t("{n} de 5 estrelas").replace("{n}", formatarNumero(v, idioma));
  return (
    <span role="img" aria-label={rotulo} className="inline-flex items-center gap-0.5 align-middle" data-estrelas={v}>
      {[0, 1, 2, 3, 4].map((i) => {
        const preenchido = Math.min(1, Math.max(0, v - i));
        return (
          <span key={i} className={`relative inline-block ${classe}`} aria-hidden>
            <Star className={`absolute inset-0 ${classe} text-border-strong`} strokeWidth={1.5} />
            {preenchido > 0 ? (
              <span className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: `${preenchido * 100}%` }}>
                <Star className={`${classe} fill-warning text-warning`} strokeWidth={1.5} />
              </span>
            ) : null}
          </span>
        );
      })}
    </span>
  );
}
