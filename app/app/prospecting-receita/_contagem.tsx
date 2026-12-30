"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { formatarContagem } from "@/lib/prospecting/receita/contagem";

type ComContagem = { contagem?: unknown } & Record<string, unknown>;

function lerContagem(search: ComContagem | null | undefined): { total: number; em: string } | null {
  const c = search?.contagem as { total?: unknown; em?: unknown } | undefined;
  return c && typeof c.total === "number" && typeof c.em === "string" ? { total: c.total, em: c.em } : null;
}

/**
 * "≈ 3.420 empresas com esses filtros". Aproximada: filtro que a API da Receita não conhece é
 * ignorado na contagem. Sem contagem (API antiga ou fora do ar), não mostra nada.
 */
export function ContagemDaBusca({ search, className }: { search: ComContagem | null | undefined; className?: string }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const c = lerContagem(search);
  if (!c) return null;
  return (
    <span
      className={className ?? "block text-xs text-muted-foreground tabular-nums"}
      title={`${t("Contagem aproximada, atualizada em")} ${new Date(c.em).toLocaleString(idioma)}`}
    >
      {formatarContagem(c.total)} {t("empresas com esses filtros")}
    </span>
  );
}

/** Pergunta de novo à API. Falha some em silêncio: a contagem é informativa. */
export function AtualizarContagem({ campanhaId, onAtualizada }: { campanhaId: string; onAtualizada: () => void }) {
  const t = useT();
  const [ocupado, setOcupado] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={ocupado}
      onClick={async () => {
        setOcupado(true);
        try {
          await apiClient.post(`/api/v1/prospecting/receita/${campanhaId}/contagem`, {});
          onAtualizada();
        } catch {
          // informativa: sem aviso
        } finally {
          setOcupado(false);
        }
      }}
    >
      {t("Atualizar contagem")}
    </Button>
  );
}
