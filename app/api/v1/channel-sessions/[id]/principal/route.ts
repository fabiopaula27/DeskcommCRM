import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/channel-sessions/[id]/principal — marca ou desmarca a conexão como
 * a PRINCIPAL da organização (`{ principal: boolean }`). Só existe uma por org
 * (índice único parcial): marcar desmarca as outras antes. Conexão arquivada é
 * recusada. Admin only; organization_id vem da sessão.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { mfaEmDivida } from "@/lib/auth/server";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ principal: z.boolean() });

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "channel_sessions", allowPlatformAdmin: true });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  if (await mfaEmDivida()) return fail("mfa_required", t("Confirme a verificação em duas etapas."), 403, { requestId });

  const { id } = await params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!z.uuid().safeParse(id).success || !parsed.success) {
    return fail("validation_failed", t("Informe principal como verdadeiro ou falso."), 400, { requestId });
  }
  const principal = parsed.data.principal;
  const orgId = authz.org.orgId;
  const admin = createAdminClient();

  const { data: canal, error: erroLeitura } = await admin
    .from("channel_sessions")
    .select("id, archived_at")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();
  if (erroLeitura) return fail("internal_error", t("Não foi possível salvar. Tente novamente."), 500, { requestId });
  if (!canal) return fail("not_found", t("Canal não encontrado."), 404, { requestId });
  if ((canal as { archived_at: string | null }).archived_at) {
    return fail("canal_arquivado", t("Esta conexão foi excluída e não pode ser a principal."), 409, { requestId });
  }

  if (principal) {
    const { error } = await admin
      .from("channel_sessions")
      .update({ is_principal: false } as never)
      .eq("organization_id", orgId)
      .neq("id", id)
      .eq("is_principal", true);
    if (error) return fail("internal_error", t("Não foi possível salvar. Tente novamente."), 500, { requestId });
  }

  const { error } = await admin
    .from("channel_sessions")
    .update({ is_principal: principal } as never)
    .eq("organization_id", orgId)
    .eq("id", id);
  if (error) {
    if ((error as { code?: string }).code === "23505") {
      return fail("principal_em_disputa", t("Outra conexão acabou de ser marcada como principal. Tente de novo."), 409, { requestId });
    }
    return fail("internal_error", t("Não foi possível salvar. Tente novamente."), 500, { requestId });
  }

  void audit({
    action: "channel.principal_changed",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "channel_session",
    resourceId: id,
    requestId,
    metadata: { principal },
  });
  return ok({ id, is_principal: principal }, { requestId });
}
