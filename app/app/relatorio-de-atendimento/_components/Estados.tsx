"use client";

import { useT } from "@/hooks/i18n/useT";

import { AvisoDaAba, Carregando } from "@/app/app/relatorios/_components/blocos/Blocos";

/** Trata carregando, erro e banco sem a migration 9136. Devolve null quando há dados. */
export function EstadoDoBloco({
  isLoading,
  isError,
  indisponivel,
}: {
  isLoading: boolean;
  isError: boolean;
  indisponivel: boolean;
}) {
  const t = useT();
  if (isLoading) return <Carregando />;
  if (isError) return <AvisoDaAba texto={t("Não consegui carregar o relatório agora. Tente de novo em instantes.")} />;
  if (indisponivel) {
    return (
      <div role="status" className="rounded-lg border border-border bg-surface p-5 text-sm">
        <p className="font-medium text-text">{t("Este relatório ainda não está disponível nesta instalação.")}</p>
        <p className="mt-1 text-text-muted">{t("Peça ao administrador para atualizar o banco (migration 9136).")}</p>
      </div>
    );
  }
  return null;
}
