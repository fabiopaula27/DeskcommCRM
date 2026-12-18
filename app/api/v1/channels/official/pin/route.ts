/**
 * POST /api/v1/channels/official/pin — revela o PIN de duas etapas guardado para o
 * número (o operador precisa dele para mover o número ou recadastrá-lo). POST e
 * auditado porque mostrar um segredo é efeito: fica registrado quem viu.
 */
import { randomUUID } from "node:crypto";
import type { NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { lerSessaoOficialParaRegistro } from "@/lib/channels/meta/registro-do-numero";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "channels_official" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId;

  const limite = await checkRateLimit(`meta-pin:${orgId}`, 10, 60);
  if (!limite.allowed) {
    return fail("rate_limited", t("Aguarde um minuto antes de tentar novamente."), 429, {
      requestId,
      headers: { "Retry-After": "60" },
    });
  }

  const admin = createAdminClient();
  const sessao = await lerSessaoOficialParaRegistro(admin, orgId);
  const pin = sessao?.meta_register_pin_encrypted
    ? await decryptWebhookSecret(admin, sessao.meta_register_pin_encrypted)
    : null;
  if (!sessao || !pin) {
    return fail("not_found", t("Nenhum PIN guardado para este número."), 404, { requestId });
  }

  void audit({
    action: "channel.meta_pin_revealed",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "channel_session",
    resourceId: sessao.id,
    requestId,
  });

  return ok({ pin });
}
