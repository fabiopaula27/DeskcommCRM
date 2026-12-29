/**
 * PUT/DELETE /api/v1/admin/cobranca/ia/chaves/:provider — a chave de IA DA
 * INSTALAÇÃO cadastrada pela tela (spec 2026-12-29-chaves-de-ia-na-tela).
 *
 * PUT testa a chave no provedor (chamada mínima, timeout curto) e só grava se
 * ele aceitar; grava cifrada em `platform_ai_keys` (fn_encrypt_oauth, o mesmo
 * mecanismo da senha SMTP) e devolve SÓ os 4 últimos. DELETE apaga a linha: o
 * runtime volta a usar a variável de ambiente, se houver.
 *
 * A chave nunca volta ao browser, nunca vai para log nem para o audit.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdminEscrita,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { requireSupportWrite } from "@/lib/impersonate/support";
import {
  ehProvedorComChaveDePlataforma,
  invalidarChavesDaInstalacao,
  type ProvedorComChaveDePlataforma,
} from "@/lib/instalacao/chaves-de-ia";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { testarChaveDeIa } from "@/lib/instalacao/testar-chave-de-ia";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";

export const dynamic = "force-dynamic";

const corpoSchema = z.strictObject({
  api_key: z
    .string()
    .trim()
    .min(8)
    .max(512)
    .regex(/^\S+$/, "A chave não pode ter espaços."),
});

type Contexto = { params: Promise<{ provider: string }> };

async function entrar(
  contexto: Contexto,
): Promise<{ requestId: string; ctx: PlatformAdminContext; provider: ProvedorComChaveDePlataforma } | Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  let ctx: PlatformAdminContext;
  try {
    ctx = await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }
  if (!(await moduloLigado(createAdminClient(), "cobranca"))) return fail("not_found", "Not found", 404, { requestId });
  const { provider } = await contexto.params;
  if (!ehProvedorComChaveDePlataforma(provider)) return fail("not_found", "Not found", 404, { requestId });
  return { requestId, ctx, provider };
}

export async function PUT(req: NextRequest, contexto: Contexto) {
  const e = await entrar(contexto);
  if (e instanceof Response) return e;
  const { requestId, ctx, provider } = e;
  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success) {
    // Sem `details`: o erro do Zod ecoaria o valor recebido, que é a chave.
    return fail("validation_failed", "Cole a chave inteira, sem espaços.", 422, { requestId });
  }
  const chave = corpo.data.api_key;

  const teste = await testarChaveDeIa(provider, chave);
  if (!teste.ok) {
    return teste.motivo === "recusada"
      ? fail("validation_failed", "O provedor recusou esta chave. Confira se ela foi copiada inteira e está ativa.", 422, { requestId })
      : fail("upstream_unavailable", "Não consegui falar com o provedor para testar a chave. Tente de novo em instantes.", 502, {
          requestId,
        });
  }

  const admin = createAdminClient();
  const cifrada = await encryptWebhookSecret(admin, chave);
  if (!cifrada) {
    return fail(
      "validation_failed",
      "A chave mestra de cifra desta instalação não está configurada; sem ela a chave não é guardada.",
      422,
      { requestId },
    );
  }
  const ultimos4 = chave.slice(-4);
  const { error } = await admin.from("platform_ai_keys").upsert(
    {
      provider,
      api_key_encrypted: cifrada,
      ultimos4,
      updated_by: ctx.user.id,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "provider" },
  );
  if (error) return fail("internal_error", "Não foi possível salvar a chave.", 500, { requestId });
  invalidarChavesDaInstalacao();
  void audit({
    action: "cobranca.chave_de_ia_trocada",
    actorUserId: ctx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    resourceType: "platform_ai_keys",
    requestId,
    metadata: { provider },
  });
  return ok({ provider, ultimos4 }, { requestId });
}

export async function DELETE(_req: NextRequest, contexto: Contexto) {
  void _req;
  const e = await entrar(contexto);
  if (e instanceof Response) return e;
  const { requestId, ctx, provider } = e;
  const { error } = await createAdminClient().from("platform_ai_keys").delete().eq("provider", provider);
  if (error) return fail("internal_error", "Não foi possível remover a chave.", 500, { requestId });
  invalidarChavesDaInstalacao();
  void audit({
    action: "cobranca.chave_de_ia_removida",
    actorUserId: ctx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    resourceType: "platform_ai_keys",
    requestId,
    metadata: { provider },
  });
  return ok({ provider, ultimos4: null }, { requestId });
}
