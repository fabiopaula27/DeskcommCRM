import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * DELETE /api/v1/scheduled-messages/[id] — cancela uma mensagem agendada (agent+).
 *
 * Não apaga: a linha vira `cancelled` (histórico na lista da conversa). Só cancela
 * enquanto `scheduled` — o filtro de status no UPDATE é o CAS contra o cron: se a
 * rodada já reivindicou a linha (`sending`), o cancelamento responde 409.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, noContent } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { STATUS_AGENDADA } from "@/lib/mensagem-agendada/tipos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function DELETE(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user, org } = authz;
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return fail("not_found", t("Mensagem agendada não encontrada."), 404, { requestId });
  }

  // A sessão só LÊ a tabela (migration 9144); a escrita é daqui, com o cliente
  // admin e o filtro manual da org da sessão.
  const supabase = createAdminClient();
  const agora = new Date().toISOString();
  const { data, error } = await supabase
    .from("scheduled_messages")
    .update({ status: STATUS_AGENDADA.cancelada, cancelled_at: agora, updated_at: agora })
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .eq("status", STATUS_AGENDADA.agendada)
    .select("id, conversation_id")
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) {
    const { data: existe } = await supabase
      .from("scheduled_messages")
      .select("id")
      .eq("id", id)
      .eq("organization_id", org.orgId)
      .maybeSingle();
    if (!existe) return fail("not_found", t("Mensagem agendada não encontrada."), 404, { requestId });
    return fail("conflict", t("Esta mensagem já não está agendada."), 409, { requestId });
  }

  void audit({
    action: "scheduled_message.cancelled",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "scheduled_message",
    resourceId: data.id,
    requestId,
    metadata: { conversation_id: (data as { conversation_id: string }).conversation_id },
  });
  return noContent(requestId);
}
