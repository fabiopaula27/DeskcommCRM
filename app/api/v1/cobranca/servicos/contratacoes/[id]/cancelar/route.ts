/**
 * POST /api/v1/cobranca/servicos/contratacoes/[id]/cancelar — a empresa cancela
 * uma contratação (migration 9141). Mensal: vale até o fim do mês pago;
 * aguardando pagamento: cancela na hora. Admin da org; a org vem da sessão.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { cancelarContratacao } from "@/lib/cobranca/servicos/reconciliar";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "cobranca_servicos", permiteOrgSuspensa: true });
  if (!authz.ok) return authz.response;
  const admin = createAdminClient();
  const { id } = await params;
  if (!(await moduloLigado(admin, "cobranca")) || !z.string().uuid().safeParse(id).success) {
    return fail("not_found", "Contratação não encontrada.", 404, { requestId });
  }
  let r;
  try {
    r = await cancelarContratacao(admin, { contratacaoId: id, orgId: authz.org.orgId });
  } catch {
    return fail("internal_error", "Não foi possível cancelar agora.", 500, { requestId });
  }
  if (r === "not_found") return fail("not_found", "Contratação não encontrada.", 404, { requestId });
  if (r === "nao_cancelavel") return fail("state_conflict", "Esta contratação não pode mais ser cancelada.", 409, { requestId });
  void audit({
    action: "cobranca.servico_cancelado",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "cobranca_servico_contratacao",
    resourceId: id,
    requestId,
    metadata: { por: "empresa" },
  });
  return ok({ id, cancelada: true }, { requestId });
}
