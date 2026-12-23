/** GET /api/v1/service-evaluations/[id] — avaliação completa (viewer+), 404 se de outra org. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { COLUNAS_DA_AVALIACAO, montarAvaliacao, resolverNomes, tabelaInexistente } from "@/lib/avaliacao-atendimento/consulta";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "service_evaluations" });
  if (!authz.ok) return authz.response;
  const organizationId = authz.org.orgId;

  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) {
    return fail("not_found", "Avaliação não encontrada.", 404, { requestId });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("service_evaluations")
    .select(COLUNAS_DA_AVALIACAO)
    .eq("organization_id", organizationId)
    .eq("id", id)
    .maybeSingle();
  if (error && tabelaInexistente(error)) return fail("not_found", "Avaliação não encontrada.", 404, { requestId });
  if (error) return fail("internal_error", "Erro ao ler a avaliação.", 500, { requestId });
  if (!data) return fail("not_found", "Avaliação não encontrada.", 404, { requestId });

  const linha = data as unknown as Parameters<typeof montarAvaliacao>[0];
  const nomes = await resolverNomes(admin as never, organizationId, [linha]);
  return ok(montarAvaliacao(linha, nomes), { requestId });
}
