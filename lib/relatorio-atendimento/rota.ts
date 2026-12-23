/**
 * O que as três rotas do painel têm em comum: manager+, org da sessão, fuso da
 * organização, filtros validados por Zod e a resposta
 * `{ data, meta: { periodo, fuso, filtros, atualizado_em } }`.
 */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

import { filtrosSchema, type FiltrosDoRelatorio } from "./consulta";

export type ContextoV2 = {
  requestId: string;
  admin: SupabaseClient;
  orgId: string;
  tz: string;
  filtros: FiltrosDoRelatorio;
};

export async function lerContextoV2(
  req: NextRequest,
): Promise<{ ok: true; ctx: ContextoV2 } | { ok: false; response: Response }> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "reports" });
  if (!authz.ok) return { ok: false, response: authz.response };

  const busca = req.nextUrl.searchParams;
  const bruto: Record<string, string> = {};
  for (const k of ["from", "to", "canal", "user_id", "setor_id"]) {
    const v = busca.get(k);
    if (v) bruto[k] = v;
  }
  const parsed = filtrosSchema.safeParse(bruto);
  if (!parsed.success) {
    return {
      ok: false,
      response: fail("validation_failed", "Filtros inválidos.", 400, {
        requestId,
        details: parsed.error.issues.map((i) => ({ campo: i.path.join("."), mensagem: i.message })),
      }),
    };
  }

  // Admin client: a org vem da sessão (authz.org.orgId), nunca da query.
  const admin = createAdminClient() as unknown as SupabaseClient;
  const { data: org } = await admin
    .from("organizations")
    .select("timezone")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  const tz = fusoUtilizavel((org as { timezone?: string | null } | null)?.timezone);

  return { ok: true, ctx: { requestId, admin, orgId: authz.org.orgId, tz, filtros: parsed.data } };
}

export function metaDoRelatorio(ctx: ContextoV2): Record<string, unknown> {
  const { from, to, ...filtros } = ctx.filtros;
  return {
    periodo: { from, to },
    fuso: ctx.tz,
    filtros,
    atualizado_em: new Date().toISOString(),
  };
}

export function respostaIndisponivel(ctx: ContextoV2): Response {
  return ok(null, { requestId: ctx.requestId, meta: { ...metaDoRelatorio(ctx), indisponivel: true } });
}

export function erroDeConsulta(ctx: ContextoV2): Response {
  return fail("internal_error", "Não consegui montar o relatório agora.", 500, { requestId: ctx.requestId });
}
