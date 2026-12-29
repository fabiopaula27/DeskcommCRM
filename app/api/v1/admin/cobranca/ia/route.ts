/**
 * PUT/DELETE /api/v1/admin/cobranca/ia — a única escritora da IA padrão das
 * empresas (`IA_PADRAO_PROVEDOR` + `IA_PADRAO_MODELO` em `platform_config`;
 * spec 2026-12-29-ia-padrao-da-organizacao).
 *
 * O provedor precisa ter chave NA INSTALAÇÃO (é ela que paga e conta tokens), e
 * o modelo precisa estar no catálogo `ai_models` daquele provedor — a mesma
 * lista que o seletor de modelo do agente mostra. DELETE apaga: agentes no
 * padrão passam a ter o turno recusado (nunca caem em outro modelo).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { CHAVE_IA_PADRAO_MODELO, CHAVE_IA_PADRAO_PROVEDOR, lerIaPadrao } from "@/lib/ai/ia-padrao";
import { ehVarianteEmLote } from "@/lib/ai/catalogo/variante-em-lote";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdminEscrita,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { lerAmbiente } from "@/lib/instalacao/ambiente";
import { gravarPelaTela, voltarAoAmbiente } from "@/lib/instalacao/config";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpoSchema = z.strictObject({
  provider: z.string().trim().min(1).max(40),
  model: z.string().trim().min(1).max(200),
});

async function entrar(): Promise<{ requestId: string; ctx: PlatformAdminContext } | Response> {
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
  return { requestId, ctx };
}

export async function PUT(req: NextRequest) {
  const e = await entrar();
  if (e instanceof Response) return e;
  const { requestId, ctx } = e;
  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success) {
    return fail("validation_failed", "Escolha a empresa de IA e o modelo.", 422, { requestId, details: corpo.error.flatten() });
  }
  const { provider, model } = corpo.data;
  if (lerAmbiente().chavesDeProvedor[provider] !== true) {
    return fail("validation_failed", `Esta instalação não tem chave de ${provider}.`, 422, { requestId });
  }
  const admin = createAdminClient();
  const { data: modelos, error } = await admin
    .from("ai_models")
    .select("model_id, supports_tools")
    .eq("provider", provider)
    .eq("model_id", model)
    .is("deprecated_at", null);
  if (error) return fail("internal_error", "Não foi possível conferir o modelo.", 500, { requestId });
  const valido = (modelos ?? []).some(
    (m: { model_id: string; supports_tools?: boolean | null }) => m.supports_tools !== false && !ehVarianteEmLote(m.model_id),
  );
  if (!valido) return fail("validation_failed", "Esse modelo não está no catálogo desta empresa de IA.", 422, { requestId });

  const de = await lerIaPadrao(admin);
  for (const [chave, valor] of [
    [CHAVE_IA_PADRAO_PROVEDOR, provider],
    [CHAVE_IA_PADRAO_MODELO, model],
  ] as const) {
    const gravado = await gravarPelaTela(chave, valor, { ehSegredo: false, ator: ctx.user.id });
    if (!gravado.ok) return fail("internal_error", "Não foi possível salvar a IA padrão.", 500, { requestId });
  }
  void audit({
    action: "cobranca.ia_padrao_salva",
    actorUserId: ctx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    resourceType: "platform_config",
    requestId,
    metadata: { de, para: { provider, model } },
  });
  return ok({ provider, model }, { requestId });
}

export async function DELETE(_req: NextRequest) {
  void _req;
  const e = await entrar();
  if (e instanceof Response) return e;
  const { requestId, ctx } = e;
  const de = await lerIaPadrao(createAdminClient());
  for (const chave of [CHAVE_IA_PADRAO_PROVEDOR, CHAVE_IA_PADRAO_MODELO]) {
    const r = await voltarAoAmbiente(chave);
    if (!r.ok) return fail("internal_error", "Não foi possível apagar a IA padrão.", 500, { requestId });
  }
  void audit({
    action: "cobranca.ia_padrao_salva",
    actorUserId: ctx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    resourceType: "platform_config",
    requestId,
    metadata: { de, para: null },
  });
  return ok({ provider: null, model: null }, { requestId });
}
