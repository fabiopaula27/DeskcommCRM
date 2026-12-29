/**
 * POST /api/v1/admin/cobranca/servicos/contratacoes/[id]/cancelar — o
 * revendedor cancela a contratação de uma empresa (migration 9141). Mesma
 * semântica da empresa: mensal vale até o fim do mês pago; aguardando
 * pagamento cancela na hora.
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
import { cancelarContratacao } from "@/lib/cobranca/servicos/reconciliar";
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
  let r;
  try {
    r = await cancelarContratacao(admin, { contratacaoId: id, orgId: null });
  } catch {
    return fail("internal_error", "Não foi possível cancelar agora.", 500, { requestId });
  }
  if (r === "not_found") return fail("not_found", "Contratação não encontrada.", 404, { requestId });
  if (r === "nao_cancelavel") return fail("state_conflict", "Esta contratação não pode mais ser cancelada.", 409, { requestId });
  void audit({
    action: "cobranca.servico_cancelado",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    resourceType: "cobranca_servico_contratacao",
    resourceId: id,
    requestId,
    metadata: { por: "revendedor" },
  });
  return ok({ id, cancelada: true }, { requestId });
}
