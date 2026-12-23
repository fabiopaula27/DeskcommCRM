/**
 * GET /api/v1/service-evaluations — lista avaliações de atendimento (viewer+).
 * Filtros: conversation_id, lead_id, system_agent_id, from, to, limit (máx. 200).
 * Exige ao menos um filtro de escopo ou período. Ordem created_at desc.
 * organization_id vem SEMPRE da sessão.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  COLUNAS_DA_AVALIACAO,
  filtrosDaListaSchema,
  montarAvaliacao,
  resolverNomes,
  tabelaInexistente,
} from "@/lib/avaliacao-atendimento/consulta";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "service_evaluations" });
  if (!authz.ok) return authz.response;
  const organizationId = authz.org.orgId;

  const parsed = filtrosDaListaSchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) {
    return fail("validation_failed", "Parâmetros inválidos.", 400, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const f = parsed.data;

  const admin = createAdminClient();
  let q = admin
    .from("service_evaluations")
    .select(COLUNAS_DA_AVALIACAO)
    .eq("organization_id", organizationId);
  if (f.conversation_id) q = q.eq("conversation_id", f.conversation_id);
  if (f.lead_id) q = q.eq("lead_id", f.lead_id);
  if (f.system_agent_id) q = q.eq("system_agent_id", f.system_agent_id);
  if (f.from) q = q.gte("created_at", f.from);
  if (f.to) q = q.lte("created_at", f.to);
  const { data, error } = await q.order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(f.limit + 1);
  // Banco ainda sem a migration 9135: não há avaliação, e isso não é erro.
  if (error && tabelaInexistente(error)) return ok([], { requestId, meta: { has_more: false, cursor: null } });
  if (error) return fail("internal_error", "Erro ao listar avaliações.", 500, { requestId });

  const todas = (data ?? []) as unknown as Parameters<typeof montarAvaliacao>[0][];
  const has_more = todas.length > f.limit;
  const pagina = todas.slice(0, f.limit);
  const nomes = await resolverNomes(admin as never, organizationId, pagina);

  return ok(
    pagina.map((l) => montarAvaliacao(l, nomes)),
    { requestId, meta: { has_more, cursor: null } },
  );
}
