/**
 * GET /api/v1/contacts/[id]/produtos — os produtos de TODOS os negócios do
 * contato, com o título do negócio, para a ficha do contato.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { semTabelaDeProdutos } from "@/lib/negocios/contexto";
import { COLUNAS_DO_ITEM, type ItemDoNegocio } from "@/lib/negocios/produtos-do-negocio";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const { id } = await ctx.params;
  const supabase = await createClient();
  const { data: leads, error: erroLeads } = await supabase
    .from("crm_leads")
    .select("id, title")
    .eq("organization_id", authz.org.orgId)
    .eq("contact_id", id);
  if (erroLeads) return fail("internal_error", "Não consegui ler os negócios.", 500, { requestId });
  const titulos = new Map(((leads ?? []) as { id: string; title: string }[]).map((l) => [l.id, l.title]));
  if (titulos.size === 0) return ok({ disponivel: true, itens: [] }, { requestId });
  const { data, error } = await supabase
    .from("crm_lead_products")
    .select(COLUNAS_DO_ITEM)
    .eq("organization_id", authz.org.orgId)
    .in("lead_id", [...titulos.keys()])
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) {
    if (semTabelaDeProdutos(error)) return ok({ disponivel: false, itens: [] }, { requestId });
    return fail("internal_error", "Não consegui ler os produtos.", 500, { requestId });
  }
  const itens = ((data ?? []) as ItemDoNegocio[]).map((i) => ({ ...i, negocio: titulos.get(i.lead_id) ?? null }));
  return ok({ disponivel: true, itens }, { requestId });
}
