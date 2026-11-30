/**
 * DELETE /api/v1/team/invites/[id] — apaga um convite REVOGADO da lista.
 *
 * Só revogado: o pendente se cancela por "Revogar" (o link ainda está na
 * caixa de alguém) e o aceito é histórico de quem entrou. Reconvidar o mesmo
 * e-mail não depende disto — o índice único da 0238 só vale para convite em
 * aberto —, isto só limpa a lista. admin-only, como revogar.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { NextRequest } from "next/server";

import { requireSupportWrite } from "@/lib/impersonate/support";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("admin", { requestId, resource: "team" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  if (!z.string().uuid().safeParse(id).success) {
    return fail("invalid_request", t("Convite inválido."), 400, { requestId });
  }

  const supabase = await createClient();
  const { data: row, error: readErr } = await supabase
    .from("team_invites")
    .select("id, email, role, revoked_at")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (readErr) return fail("internal_error", readErr.message, 500, { requestId });
  if (!row) return fail("not_found", t("Convite não encontrado."), 404, { requestId });
  if (!row.revoked_at) {
    return fail("state_conflict", t("Só dá para excluir convite revogado."), 409, { requestId });
  }

  const { error: delErr } = await supabase
    .from("team_invites")
    .delete()
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .not("revoked_at", "is", null);
  if (delErr) return fail("internal_error", delErr.message, 500, { requestId });

  await audit({
    action: "member.invite_deleted",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "membership",
    resourceId: id,
    requestId,
    metadata: { email: row.email as string, role: row.role as string },
  });

  return ok({ id, deleted: true }, { requestId });
}
