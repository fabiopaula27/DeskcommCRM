/**
 * PATCH  /api/v1/leads/[id]/produtos/[itemId] — quantidade, preço (inclusive
 *        "definir preço" depois do orçamento), desconto, vendido.
 * DELETE /api/v1/leads/[id]/produtos/[itemId] — tira o produto do negócio.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { contextoDoNegocio } from "@/lib/negocios/contexto";
import { COLUNAS_DO_ITEM, edicaoDoItemSchema, type ItemDoNegocio } from "@/lib/negocios/produtos-do-negocio";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; itemId: string }> };

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const { id, itemId } = await ctx.params;
  const c = await contextoDoNegocio(id, requestId, "agent");
  if (!c.ok) return c.response;
  const v = edicaoDoItemSchema.safeParse(await req.json().catch(() => null));
  if (!v.success) return fail("validation_failed", v.error.issues[0]?.message ?? "Dados inválidos.", 400, { requestId });
  const { data, error } = await c.supabase
    .from("crm_lead_products")
    .update(v.data)
    .eq("id", itemId)
    .eq("organization_id", c.orgId)
    .eq("lead_id", c.leadId)
    .select(COLUNAS_DO_ITEM)
    .maybeSingle();
  if (error) return fail("internal_error", "Não consegui salvar o produto.", 500, { requestId });
  if (!data) return fail("not_found", "Produto não encontrado neste negócio.", 404, { requestId });
  return ok({ item: data as ItemDoNegocio }, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const { id, itemId } = await ctx.params;
  const c = await contextoDoNegocio(id, requestId, "agent");
  if (!c.ok) return c.response;
  const { data, error } = await c.supabase
    .from("crm_lead_products")
    .delete()
    .eq("id", itemId)
    .eq("organization_id", c.orgId)
    .eq("lead_id", c.leadId)
    .select("id");
  if (error) return fail("internal_error", "Não consegui remover o produto.", 500, { requestId });
  if (!data?.length) return fail("not_found", "Produto não encontrado neste negócio.", 404, { requestId });
  return ok({ removido: true }, { requestId });
}
