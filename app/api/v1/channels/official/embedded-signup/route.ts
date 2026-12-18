/**
 * POST /api/v1/channels/official/embedded-signup — conclui a conexão pela janela
 * oficial da Meta (Embedded Signup).
 *
 * O browser entrega o `code` do `FB.login` e os ids do evento `WA_EMBEDDED_SIGNUP`.
 * Aqui: troca o `code` por token NO SERVIDOR (o app secret nunca vai ao browser),
 * reusa o miolo da conexão manual e, para número NOVO, registra o número na Cloud
 * API com um PIN de duas etapas guardado cifrado. Em coexistência o número já está
 * no app WhatsApp Business e o `/register` não se aplica.
 *
 * Falha do `/register` NÃO desfaz a conexão: o desfecho é gravado e a tela oferece
 * tentar de novo (`POST …/register`). Token, PIN e `code` nunca voltam na resposta.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { trocarCodePorToken } from "@/lib/channels/meta/cadastro-incorporado-graph";
import { conectarCanalOficial } from "@/lib/channels/meta/conectar";
import {
  type DesfechoDoRegistro,
  lerSessaoOficialParaRegistroComStatus,
  registrarNumeroComPinGuardado,
} from "@/lib/channels/meta/registro-do-numero";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { basePublicaDoWebhookMeta } from "@/lib/webhooks/url-publica";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const corpoSchema = z.object({
  code: z.string().min(10).max(2000),
  phone_number_id: z.string().regex(/^\d+$/),
  waba_id: z.string().regex(/^\d+$/),
  modo: z.enum(["novo", "coexistencia"]),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "channels_official" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId;

  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_request", t("Dados da janela da Meta incompletos. Abra a janela de novo."), 422, {
      requestId,
    });
  }
  const { code, phone_number_id, waba_id, modo } = parsed.data;

  const limite = await checkRateLimit(`meta-embedded-signup:${orgId}`, 10, 60);
  if (!limite.allowed) {
    return fail("rate_limited", t("Aguarde um minuto antes de tentar novamente."), 429, {
      requestId,
      headers: { "Retry-After": "60" },
    });
  }

  const troca = await trocarCodePorToken(code);
  if (!troca.ok) {
    return fail(
      "invalid_request",
      t("A Meta não aceitou a autorização da janela. Abra a janela de novo e conclua a conexão."),
      422,
      { requestId, details: { motivo_meta: troca.motivo } },
    );
  }

  const resultado = await conectarCanalOficial({
    orgId,
    userId: authz.user.id,
    requestId,
    idioma: authz.user.idioma,
    phoneNumberId: phone_number_id,
    wabaId: waba_id,
    token: troca.token,
    base: basePublicaDoWebhookMeta(req),
    extras: { meta_onboarding_modo: modo },
  });
  if (!resultado.ok) {
    return fail(resultado.code, resultado.message, resultado.status, {
      requestId,
      ...(resultado.details !== undefined ? { details: resultado.details } : {}),
    });
  }

  // Reconexão em `novo` reusa o PIN já guardado: gerar outro trocaria a
  // verificação em duas etapas do número a cada reconexão.
  let registro: DesfechoDoRegistro | null = null;
  if (modo === "novo") {
    const admin = createAdminClient();
    const lido = await lerSessaoOficialParaRegistroComStatus(admin, orgId);
    if (!lido.ok) {
      // Sem saber se já há PIN, gerar outro poderia sobrescrever o que a Meta
      // tem aplicado. Não chama a Meta; a tela oferece "Tentar de novo".
      logger.warn("[meta.embedded-signup] registro adiado: leitura da sessão falhou", {
        organization_id: orgId,
        channel_session_id: resultado.channelSessionId,
      });
      registro = {
        registrado: false,
        erro: t("Não foi possível ler a conexão para registrar o número. Use “Tentar de novo”."),
      };
    } else {
      const sessao = lido.sessao;
      registro = await registrarNumeroComPinGuardado({
        admin,
        orgId,
        channelSessionId: resultado.channelSessionId,
        phoneNumberId: phone_number_id,
        token: troca.token,
        pinCifrado:
          sessao?.id === resultado.channelSessionId ? sessao.meta_register_pin_encrypted : null,
      });
    }
  }

  void audit({
    action: "channel.meta_embedded_signup_connected",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "channel_session",
    resourceId: resultado.channelSessionId,
    requestId,
    metadata: { modo, phone_number_id },
  });

  const webhook = resultado.webhook;
  return ok({
    connected: true,
    displayName: resultado.displayName,
    phoneNumber: resultado.phoneNumber,
    webhookRegistro: webhook
      ? { registrado: webhook.registrado, url: webhook.url, erro: webhook.erro, em: webhook.em }
      : null,
    registro,
  });
}
