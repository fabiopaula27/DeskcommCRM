/**
 * GET  /api/v1/admin/novidades — lista (até 200, mais recentes primeiro).
 * POST /api/v1/admin/novidades — publica uma novidade para todos os usuários.
 *
 * Tabela de plataforma (sem organization_id): só o admin client a alcança, e
 * só depois de `requirePlatformAdmin*`.
 */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdmin,
  requirePlatformAdminEscrita,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { COLUNAS_DA_NOVIDADE, novidadeSchema, type Novidade } from "@/lib/novidades/schema";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  const requestId = randomUUID();
  try {
    await requirePlatformAdmin();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }
  const { data, error } = await createAdminClient()
    .from("platform_news" as never)
    .select(COLUNAS_DA_NOVIDADE)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(200);
  if (error) return fail("internal_error", "Não foi possível listar as novidades", 500, { requestId });
  return ok((data ?? []) as unknown as Novidade[], { requestId });
}

export async function POST(req: NextRequest) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  const corpo = novidadeSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success) {
    return fail("validation_failed", "Novidade inválida", 400, { requestId, details: corpo.error.flatten() });
  }

  const { data, error } = await createAdminClient()
    .from("platform_news" as never)
    .insert({ ...corpo.data, created_by: adminCtx.user.id } as never)
    .select(COLUNAS_DA_NOVIDADE)
    .single();
  if (error || !data) return fail("internal_error", "Não foi possível publicar a novidade", 500, { requestId });

  const novidade = data as unknown as Novidade;
  void audit({
    action: "platform_admin.novidade_criada",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    resourceType: "platform_news",
    resourceId: novidade.id,
    requestId,
    bypassedRls: true,
    metadata: { tipo: novidade.tipo },
  });
  return ok(novidade, { requestId, status: 201 });
}
