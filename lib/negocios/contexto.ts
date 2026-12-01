/**
 * Papel + organização + negócio visível (a RLS de crm_leads decide quem vê).
 * Negócio de outra empresa ou fora do alcance da pessoa: 404.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { Role } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

export type ContextoDoNegocio = { ok: true; supabase: SupabaseClient; orgId: string; userId: string; leadId: string };

export async function contextoDoNegocio(
  leadId: string,
  requestId: string,
  papel: Role,
): Promise<ContextoDoNegocio | { ok: false; response: Response }> {
  const authz = await requireRole(papel, { requestId, resource: "leads" });
  if (!authz.ok) return { ok: false, response: authz.response };
  const supabase = (await createClient()) as unknown as SupabaseClient;
  const { data } = await supabase
    .from("crm_leads")
    .select("id")
    .eq("id", leadId)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (!data) return { ok: false, response: fail("not_found", "Negócio não encontrado.", 404, { requestId }) };
  return { ok: true, supabase, orgId: authz.org.orgId, userId: authz.user.id, leadId };
}

/** A tabela/coluna não existe (migration 9117 não rodou). */
export function semTabelaDeProdutos(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "42P01" || code === "PGRST205" || code === "42703";
}
