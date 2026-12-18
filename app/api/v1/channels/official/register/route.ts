/**
 * POST /api/v1/channels/official/register — tenta de novo o `/register` do número
 * na Cloud API. Usa o PIN já guardado (gera e guarda se não houver): duas
 * tentativas usam o MESMO PIN. Sem corpo.
 */
import { randomUUID } from "node:crypto";
import type { NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  lerSessaoOficialParaRegistro,
  registrarNumeroComPinGuardado,
} from "@/lib/channels/meta/registro-do-numero";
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

  const limite = await checkRateLimit(`meta-register:${orgId}`, 10, 60);
  if (!limite.allowed) {
    return fail("rate_limited", t("Aguarde um minuto antes de tentar novamente."), 429, {
      requestId,
      headers: { "Retry-After": "60" },
    });
  }

  const admin = createAdminClient();
  const sessao = await lerSessaoOficialParaRegistro(admin, orgId);
  if (!sessao?.meta_phone_number_id || !sessao.meta_token_encrypted) {
    return fail("not_found", t("Nenhum canal oficial conectado."), 404, { requestId });
  }
  const token = await decryptWebhookSecret(admin, sessao.meta_token_encrypted);
  if (!token) {
    return fail("invalid_request", t("Não foi possível ler a credencial do canal neste servidor."), 422, {
      requestId,
    });
  }

  const registro = await registrarNumeroComPinGuardado({
    admin,
    orgId,
    channelSessionId: sessao.id,
    phoneNumberId: sessao.meta_phone_number_id,
    token,
    pinCifrado: sessao.meta_register_pin_encrypted,
  });

  void audit({
    action: "channel.meta_register_retried",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "channel_session",
    resourceId: sessao.id,
    requestId,
    metadata: { registrado: registro.registrado },
  });

  return ok(registro);
}
