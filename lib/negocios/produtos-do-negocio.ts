/**
 * Produtos de um negócio (migration 9117): o item guarda o nome do produto no
 * momento em que entrou e o preço unitário — `null` = "a definir", o caso do
 * produto "sob orçamento" antes de o vendedor preencher o valor combinado.
 */
import { z } from "zod";

export type ItemDoNegocio = {
  id: string;
  lead_id: string;
  product_id: string | null;
  nome: string;
  tipo_de_preco: "fixo" | "orcamento";
  quantidade: number;
  preco_unit_cents: number | null;
  desconto_cents: number;
  vendido: boolean;
  created_at: string;
};

export const COLUNAS_DO_ITEM =
  "id, lead_id, product_id, nome, tipo_de_preco, quantidade, preco_unit_cents, desconto_cents, vendido, created_at";

export const novoItemSchema = z.object({
  product_id: z.string().uuid(),
  quantidade: z.number().positive().max(1_000_000).default(1),
  /** Ausente/nulo = usa o preço do produto quando ele é "fixo"; "a definir" quando é "sob orçamento". */
  preco_unit_cents: z.number().int().min(0).nullable().optional(),
  desconto_cents: z.number().int().min(0).default(0),
  vendido: z.boolean().default(false),
});

export const edicaoDoItemSchema = z
  .object({
    quantidade: z.number().positive().max(1_000_000),
    preco_unit_cents: z.number().int().min(0).nullable(),
    desconto_cents: z.number().int().min(0),
    vendido: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nada para mudar.");

/** O preço com que o item nasce: o pedido explícito; senão o do produto se for fixo; senão a definir. */
export function precoInicial(
  produto: { preco_cents: number; tipo_de_preco: "fixo" | "orcamento" },
  pedido: number | null | undefined,
): number | null {
  if (pedido !== undefined && pedido !== null) return pedido;
  return produto.tipo_de_preco === "fixo" ? produto.preco_cents : null;
}

export function subtotalDoItem(i: Pick<ItemDoNegocio, "quantidade" | "preco_unit_cents" | "desconto_cents">): number | null {
  if (i.preco_unit_cents === null) return null;
  return Math.max(0, Math.round(i.quantidade * i.preco_unit_cents) - i.desconto_cents);
}

/** Total dos itens com preço, e quantos ainda estão "a definir". */
export function totalDosItens(itens: ItemDoNegocio[]): { totalCents: number; aDefinir: number; vendidoCents: number } {
  let totalCents = 0;
  let aDefinir = 0;
  let vendidoCents = 0;
  for (const i of itens) {
    const s = subtotalDoItem(i);
    if (s === null) {
      aDefinir++;
      continue;
    }
    totalCents += s;
    if (i.vendido) vendidoCents += s;
  }
  return { totalCents, aDefinir, vendidoCents };
}
