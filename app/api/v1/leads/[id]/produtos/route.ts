/**
 * GET  /api/v1/leads/[id]/produtos — os produtos do negócio.
 * POST /api/v1/leads/[id]/produtos — adiciona um produto do catálogo. Produto
 *      de preço fixo entra com o preço do catálogo; "sob orçamento" entra a definir.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { contextoDoNegocio, semTabelaDeProdutos } from "@/lib/negocios/contexto";
import { COLUNAS_DO_ITEM, novoItemSchema, precoInicial, type ItemDoNegocio } from "@/lib/negocios/produtos-do-negocio";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, ctx: Ctx) {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  const c = await contextoDoNegocio(id, requestId, "viewer");
  if (!c.ok) return c.response;
  const { data, error } = await c.supabase
    .from("crm_lead_products")
    .select(COLUNAS_DO_ITEM)
    .eq("organization_id", c.orgId)
    .eq("lead_id", c.leadId)
    .order("created_at", { ascending: true });
  if (error) {
    if (semTabelaDeProdutos(error)) return ok({ disponivel: false, itens: [] }, { requestId });
    return fail("internal_error", "Não consegui ler os produtos.", 500, { requestId });
  }
  return ok({ disponivel: true, itens: (data ?? []) as ItemDoNegocio[] }, { requestId });
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const { id } = await ctx.params;
  const c = await contextoDoNegocio(id, requestId, "agent");
  if (!c.ok) return c.response;
  const v = novoItemSchema.safeParse(await req.json().catch(() => null));
  if (!v.success) return fail("validation_failed", v.error.issues[0]?.message ?? "Dados inválidos.", 400, { requestId });

  const { data: produto } = await c.supabase
    .from("catalog_products")
    .select("id, nome, preco_cents, tipo_de_preco")
    .eq("id", v.data.product_id)
    .eq("organization_id", c.orgId)
    .maybeSingle();
  const p = produto as { id: string; nome: string; preco_cents: number; tipo_de_preco: "fixo" | "orcamento" | null } | null;
  if (!p) return fail("not_found", "Produto não encontrado.", 404, { requestId });
  const tipo = p.tipo_de_preco ?? "fixo";

  const { data, error } = await c.supabase
    .from("crm_lead_products")
    .insert({
      organization_id: c.orgId,
      lead_id: c.leadId,
      product_id: p.id,
      nome: p.nome,
      tipo_de_preco: tipo,
      quantidade: v.data.quantidade,
      preco_unit_cents: precoInicial({ preco_cents: p.preco_cents, tipo_de_preco: tipo }, v.data.preco_unit_cents),
      desconto_cents: v.data.desconto_cents,
      vendido: v.data.vendido,
      created_by: c.userId,
    })
    .select(COLUNAS_DO_ITEM)
    .single();
  if (error || !data) {
    if (semTabelaDeProdutos(error)) {
      return fail("not_available", "Rode a migration 9117 (produtos no negócio).", 409, { requestId });
    }
    return fail("internal_error", "Não consegui adicionar o produto.", 500, { requestId });
  }
  return ok({ item: data as ItemDoNegocio }, { requestId, status: 201 });
}
