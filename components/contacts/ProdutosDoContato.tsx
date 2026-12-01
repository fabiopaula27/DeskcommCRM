"use client";

/**
 * Os produtos de todos os negócios do contato, na ficha do contato. Só leitura:
 * quem muda produto muda no negócio, onde está o contexto (preço, orçamento).
 */
import { useQuery } from "@tanstack/react-query";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { formatValorDoNegocio, MOEDA_PADRAO } from "@/lib/money";
import { subtotalDoItem, totalDosItens, type ItemDoNegocio } from "@/lib/negocios/produtos-do-negocio";
import { ShoppingCart } from "@/lib/ui/icons";

type ItemComNegocio = ItemDoNegocio & { negocio: string | null };

export function ProdutosDoContato({ contactId, moeda = MOEDA_PADRAO }: { contactId: string; moeda?: string }) {
  const t = useT();
  const q = useQuery({
    queryKey: ["produtos-do-contato", contactId],
    queryFn: async () =>
      (await apiClient.get<{ data: { disponivel: boolean; itens: ItemComNegocio[] } }>(`/api/v1/contacts/${contactId}/produtos`)).data,
  });
  const itens = q.data?.itens ?? [];
  if (!q.data?.disponivel || itens.length === 0) return null;
  const total = totalDosItens(itens);

  return (
    <Card className="space-y-3 p-4" data-testid="produtos-do-contato">
      <div className="flex items-center gap-2">
        <ShoppingCart size={18} aria-hidden />
        <h3 className="text-sm font-semibold">{t("Produtos / Serviços")}</h3>
        <span className="ml-auto text-sm">
          {t("Total")}: <strong className="tabular-nums">{formatValorDoNegocio(total.totalCents, moeda)}</strong>
          {total.aDefinir > 0 && <span className="ml-1 text-text-muted">(+{total.aDefinir} {t("a definir")})</span>}
        </span>
      </div>
      <ul className="divide-y divide-border rounded-md border border-border">
        {itens.map((i) => {
          const sub = subtotalDoItem(i);
          return (
            <li key={i.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{i.nome}</span>
              {i.negocio && <span className="truncate text-xs text-text-muted">{i.negocio}</span>}
              <span className="tabular-nums text-text-muted">{i.quantidade.toLocaleString("pt-BR")}×</span>
              <span className="w-24 text-right font-semibold tabular-nums">
                {sub === null ? t("a definir") : formatValorDoNegocio(sub, moeda)}
              </span>
              {i.vendido && <Badge className="bg-emerald-600 text-white">{t("vendido")}</Badge>}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
