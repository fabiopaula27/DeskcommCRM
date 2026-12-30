"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { formatarContagem, pendenteRestanteMs } from "@/lib/prospecting/receita/contagem";

type ComContagem = { contagem?: unknown } & Record<string, unknown>;

function lerContagem(search: ComContagem | null | undefined): { total: number; em: string } | null {
  const c = search?.contagem as { total?: unknown; em?: unknown } | undefined;
  return c && typeof c.total === "number" && typeof c.em === "string" ? { total: c.total, em: c.em } : null;
}

/**
 * "≈ 3.420 empresas com esses filtros". Aproximada: filtro que a API da Receita não conhece é
 * ignorado na contagem. Contando em segundo plano: "contando…". Sem contagem (API antiga
 * ou fora do ar), não mostra nada.
 */
export function ContagemDaBusca({ search, className }: { search: ComContagem | null | undefined; className?: string }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const c = lerContagem(search);
  const [agora, setAgora] = useState(() => Date.now());
  const restante = pendenteRestanteMs(search, agora);
  // Sem resposta em 2 min a marca vence, mesmo que a lista não recarregue.
  useEffect(() => {
    if (!restante) return;
    const relogio = setTimeout(() => setAgora(Date.now()), pendenteRestanteMs(search, Date.now()));
    return () => clearTimeout(relogio);
  }, [search, restante]);
  const classe = className ?? "block text-xs text-muted-foreground tabular-nums";
  if (restante) return <span className={classe}>{t("contando…")}</span>;
  if (!c) return null;
  return (
    <span
      className={classe}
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
      aria-busy={ocupado}
      onClick={async () => {
        setOcupado(true);
        try {
          // A rota espera a API por até 36s; o padrão do cliente (30s) desistiria antes.
          await apiClient.post(`/api/v1/prospecting/receita/${campanhaId}/contagem`, {}, { timeoutMs: 45_000 });
          onAtualizada();
        } catch {
          // informativa: sem aviso
        } finally {
          setOcupado(false);
        }
      }}
    >
      {ocupado ? (
        <>
          <span aria-hidden className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
          {t("contando…")}
        </>
      ) : (
        t("Atualizar contagem")
      )}
    </Button>
  );
}
