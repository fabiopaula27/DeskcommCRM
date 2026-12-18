/**
 * PATCH  /api/v1/admin/novidades/[id] — edição parcial.
 * DELETE /api/v1/admin/novidades/[id] — apaga (as leituras vão junto, cascade).
 */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdminEscrita,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { COLUNAS_DA_NOVIDADE, edicaoDeNovidadeSchema, type Novidade } from "@/lib/novidades/schema";
import { createAdminClient } from "@/lib/supabase/admin";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return fail("not_found", "Novidade não encontrada", 404, { requestId });
  }

  const bruto = await req.json().catch(() => null);
  const corpo = edicaoDeNovidadeSchema.safeParse(bruto);
  if (!corpo.success) {
    return fail("validation_failed", "Edição inválida", 400, { requestId, details: corpo.error.flatten() });
  }
  // `itens` tem default no schema: só vale o que o corpo realmente trouxe.
  const enviados = new Set(Object.keys(bruto as Record<string, unknown>));
  const campos = Object.fromEntries(Object.entries(corpo.data).filter(([k]) => enviados.has(k)));
  if (Object.keys(campos).length === 0) {
    return fail("validation_failed", "Nada para alterar", 400, { requestId });
  }

  const { data, error } = await createAdminClient()
    .from("platform_news" as never)
    .update({ ...campos, updated_at: new Date().toISOString() } as never)
    .eq("id", id)
    .select(COLUNAS_DA_NOVIDADE)
    .maybeSingle();
  if (error) return fail("internal_error", "Não foi possível salvar a novidade", 500, { requestId });
  if (!data) return fail("not_found", "Novidade não encontrada", 404, { requestId });

  void audit({
    action: "platform_admin.novidade_editada",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    resourceType: "platform_news",
    resourceId: id,
    requestId,
    bypassedRls: true,
    metadata: { campos: Object.keys(campos) },
  });
  return ok(data as unknown as Novidade, { requestId });
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return fail("not_found", "Novidade não encontrada", 404, { requestId });
  }

  const { data, error } = await createAdminClient()
    .from("platform_news" as never)
    .delete()
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error) return fail("internal_error", "Não foi possível apagar a novidade", 500, { requestId });
  if (!data) return fail("not_found", "Novidade não encontrada", 404, { requestId });

  void audit({
    action: "platform_admin.novidade_apagada",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    resourceType: "platform_news",
    resourceId: id,
    requestId,
    bypassedRls: true,
  });
  return ok({ id }, { requestId });
}
