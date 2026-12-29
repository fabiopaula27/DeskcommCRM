"use client";
import { Badge } from "@/components/ui/badge";
import { useT } from "@/hooks/i18n/useT";

/** Saldo na API da Receita, como veio na última consulta. Sem saldo lido, não mostra nada. */
export function SeloDeCreditos({ creditos, lidosEm }: { creditos?: number | null; lidosEm?: string | null }) {
  const t = useT();
  if (creditos == null) return null;
  return (
    <Badge
      variant="secondary"
      className="self-center tabular-nums"
      title={lidosEm ? `${t("Atualizado em")} ${new Date(lidosEm).toLocaleString("pt-BR")}` : undefined}
    >
      {t("Créditos")}: {Number(creditos).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}
    </Badge>
  );
}
