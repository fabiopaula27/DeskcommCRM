/**
 * POST /api/v1/admin/cobranca/servicos/contratacoes/[id]/entregue — o
 * revendedor marca como entregue um serviço `outro` pago (migration 9141): a
 * linha "a entregar" do painel some.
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
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }
  const admin = createAdminClient();
  const { id } = await params;
  if (!(await moduloLigado(admin, "cobranca")) || !z.string().uuid().safeParse(id).success) {
    return fail("not_found", "Contratação não encontrada.", 404, { requestId });
  }
  const { data, error } = await admin
    .from("cobranca_servicos_contratacoes")
    .update({ entregue_em: new Date().toISOString() })
    .eq("id", id)
    .eq("efeito", "outro")
    .is("entregue_em", null)
    .in("situacao", ["ativa", "concluida"])
    .select("id, organization_id");
  if (error) return fail("internal_error", "Não foi possível marcar a entrega.", 500, { requestId });
  const linha = ((data ?? []) as Array<{ id: string; organization_id: string }>)[0];
  if (!linha) return fail("state_conflict", "Nada a entregar nesta contratação.", 409, { requestId });
  void audit({
    action: "cobranca.servico_entregue",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    organizationId: linha.organization_id,
    resourceType: "cobranca_servico_contratacao",
    resourceId: id,
    requestId,
  });
  return ok({ id, entregue: true }, { requestId });
}
