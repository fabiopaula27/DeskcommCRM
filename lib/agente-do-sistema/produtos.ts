/**
 * O agente padrão preenche os produtos do negócio — a regra pura.
 *
 * Só acrescenta: nunca remove item e nunca duplica um `product_id` que já está
 * no negócio. Produto fora do catálogo passado (de outra organização, inativo
 * ou inventado) é ignorado e citado. O valor do negócio só é regravado quando
 * ele está vazio (nulo/0) ou ainda é o total dos itens de antes — valor
 * digitado à mão, diferente disso, fica.
 */
import { precoInicial, totalDosItens, type ItemDoNegocio } from "@/lib/negocios/produtos-do-negocio";

export const LIMITE_DO_CATALOGO_NO_PROMPT = 200;

export interface ProdutoDoCatalogo {
  id: string;
  nome: string;
  preco_cents: number;
  tipo_de_preco: "fixo" | "orcamento";
}

export interface PedidoDeProduto {
  product_id: string;
  quantidade?: number;
  preco_unit_cents?: number;
}

/** Item que o cliente pediu e que não tem equivalente no catálogo. */
export interface ItemSemCatalogo {
  nome: string;
  /** Sem preço na fonte → o item fica de fora (nunca inventar preço). */
  preco_unit_cents?: number;
  quantidade?: number;
}

/**
 * Junta os itens sem equivalente numa ÚNICA linha do produto padrão: quantidade 1,
 * preço = soma de quantidade × preço. Os nomes originais voltam para a nota do negócio.
 */
export function colapsarSemCatalogo(
  produtoPadraoId: string,
  itens: ItemSemCatalogo[],
): { pedido: PedidoDeProduto; nomes: string[] } | null {
  const comPreco = itens.filter(
    (i): i is ItemSemCatalogo & { preco_unit_cents: number } => typeof i.preco_unit_cents === "number",
  );
  if (comPreco.length === 0) return null;
  const soma = comPreco.reduce((acc, i) => acc + Math.round((i.quantidade ?? 1) * i.preco_unit_cents), 0);
  const nomes: string[] = [];
  for (const i of comPreco) {
    const nome = i.nome.trim();
    if (nome !== "" && !nomes.includes(nome)) nomes.push(nome);
  }
  return { pedido: { product_id: produtoPadraoId, quantidade: 1, preco_unit_cents: soma }, nomes };
}

/**
 * Junta os pedidos do catálogo com a linha somada do produto padrão. Quando há
 * linha somada, o padrão que veio em `itens` sai — senão a regra "primeira
 * ocorrência vence" descartaria a soma e a nota mentiria.
 */
export function montarPedidos(
  pedidosDoCatalogo: PedidoDeProduto[],
  padraoId: string | null | undefined,
  semCatalogo: ItemSemCatalogo[] | undefined,
): { pedidos: PedidoDeProduto[]; nomes: string[] } {
  const colapsado = padraoId && semCatalogo ? colapsarSemCatalogo(padraoId, semCatalogo) : null;
  if (!colapsado) return { pedidos: pedidosDoCatalogo, nomes: [] };
  return {
    pedidos: [...pedidosDoCatalogo.filter((p) => p.product_id !== padraoId), colapsado.pedido],
    nomes: colapsado.nomes,
  };
}

export function notaDeSemCatalogo(nomeDoProdutoPadrao: string, nomes: string[]): string {
  return `Itens lançados em ${nomeDoProdutoPadrao}: ${nomes.join(", ")}`;
}

export type ItemExistente = Pick<ItemDoNegocio, "product_id" | "quantidade" | "preco_unit_cents" | "desconto_cents" | "vendido">;

export interface ItemNovo {
  product_id: string;
  nome: string;
  tipo_de_preco: "fixo" | "orcamento";
  quantidade: number;
  preco_unit_cents: number | null;
}

export interface PlanoDeProdutos {
  novos: ItemNovo[];
  jaNoNegocio: string[];
  ignorados: string[];
  /** `null` = não mexe no valor do negócio. */
  novoValorCents: number | null;
}

function total(itens: ItemExistente[]): number {
  return totalDosItens(itens.map((i) => ({ ...i, id: "", lead_id: "", nome: "", tipo_de_preco: "fixo", created_at: "" }))).totalCents;
}

export function planejarProdutos(e: {
  pedidos: PedidoDeProduto[];
  catalogo: ProdutoDoCatalogo[];
  existentes: ItemExistente[];
  valorAtualCents: number | null;
}): PlanoDeProdutos {
  const porId = new Map(e.catalogo.map((p) => [p.id, p]));
  const presentes = new Set(e.existentes.map((i) => i.product_id).filter((v): v is string => v !== null));
  const novos: ItemNovo[] = [];
  const jaNoNegocio: string[] = [];
  const ignorados: string[] = [];
  for (const pedido of e.pedidos) {
    const produto = porId.get(pedido.product_id);
    if (!produto) {
      if (!ignorados.includes(pedido.product_id)) ignorados.push(pedido.product_id);
      continue;
    }
    if (presentes.has(produto.id)) {
      if (!jaNoNegocio.includes(produto.id) && !novos.some((n) => n.product_id === produto.id)) jaNoNegocio.push(produto.id);
      continue;
    }
    presentes.add(produto.id);
    novos.push({
      product_id: produto.id,
      nome: produto.nome,
      tipo_de_preco: produto.tipo_de_preco,
      quantidade: pedido.quantidade ?? 1,
      preco_unit_cents: precoInicial(produto, pedido.preco_unit_cents),
    });
  }
  const antes = total(e.existentes);
  const depois = total([
    ...e.existentes,
    ...novos.map((n) => ({ product_id: n.product_id, quantidade: n.quantidade, preco_unit_cents: n.preco_unit_cents, desconto_cents: 0, vendido: false })),
  ]);
  const atual = e.valorAtualCents ?? 0;
  const podeGravar = atual === 0 || atual === antes;
  const novoValorCents = novos.length > 0 && podeGravar && depois !== atual ? depois : null;
  return { novos, jaNoNegocio, ignorados, novoValorCents };
}
