"use client";

/**
 * No card do funil: os produtos/serviços do negócio com o valor de cada um e o
 * total em cima, e os botões "Negócio fechado" / "Negócio descartado" — os
 * mesmos "Marcar como ganho/perdido" do menu ⋯ (mesma mutação, mesmo diálogo
 * de motivo da perda). Botões só para negócio em aberto e quem pode editar.
 */
import { useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { useWinLead } from "@/hooks/kanban/useUpdateLead";
import { formatValorDoNegocio, MOEDA_PADRAO } from "@/lib/money";
import type { Lead } from "@/lib/types/leads";
import { CheckCircle, ShoppingCart, XCircle } from "@/lib/ui/icons";

import { LoseLeadDialog } from "./LoseLeadDialog";

interface Props {
  lead: Pick<Lead, "id" | "status" | "produtos">;
  pipelineId: string;
  moeda: string | null;
  podeDecidir: boolean;
}

export function ProdutosEFechamentoNoCard({ lead, pipelineId, moeda, podeDecidir }: Props) {
  const t = useT();
  const ganhar = useWinLead(pipelineId);
  const [perderAberto, setPerderAberto] = useState(false);
  const itens = lead.produtos ?? [];
  const m = moeda ?? MOEDA_PADRAO;
  const total = itens.reduce((s, i) => s + (i.subtotal_cents ?? 0), 0);
  const emAberto = lead.status === "open";
  const parar = (e: React.SyntheticEvent) => e.stopPropagation();

  if (itens.length === 0 && !(podeDecidir && emAberto)) return null;

  return (
    <div className="mt-2 space-y-2" data-testid="produtos-no-card">
      {itens.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] text-text-muted">
            {t("Total")}:{" "}
            <strong className="text-sm text-text tabular-nums">{formatValorDoNegocio(total, m)}</strong>
          </p>
          <ul className="space-y-1">
            {itens.map((i) => (
              <li
                key={i.id}
                className="flex items-center gap-1.5 rounded-md border-l-2 border-primary/60 bg-muted/50 px-2 py-1 text-xs"
              >
                <ShoppingCart size={12} className="shrink-0 text-text-muted" aria-hidden />
                <span className="min-w-0 flex-1 truncate" title={i.nome}>
                  {i.nome}
                </span>
                <span className="shrink-0 font-semibold tabular-nums">
                  {i.subtotal_cents === null ? t("a definir") : formatValorDoNegocio(i.subtotal_cents, m)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {podeDecidir && emAberto && (
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              ganhar.mutate({ leadId: lead.id });
            }}
            onPointerDown={parar}
            disabled={ganhar.isPending}
            className="inline-flex items-center justify-center gap-1 rounded-md bg-emerald-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            <CheckCircle size={13} aria-hidden /> {t("Negócio fechado")}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPerderAberto(true);
            }}
            onPointerDown={parar}
            className="inline-flex items-center justify-center gap-1 rounded-md bg-red-500 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-red-600"
          >
            <XCircle size={13} aria-hidden /> {t("Negócio descartado")}
          </button>
        </div>
      )}
      <div onClick={parar} onPointerDown={parar}>
        <LoseLeadDialog open={perderAberto} onOpenChange={setPerderAberto} leadId={lead.id} pipelineId={pipelineId} />
      </div>
    </div>
  );
}
