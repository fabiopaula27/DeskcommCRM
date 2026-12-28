/**
 * POST /api/v1/admin/tenants/[id]/tokens — o dono da instalação credita (ou
 * estorna, com quantidade negativa) tokens de IA a UMA empresa (spec
 * 2026-12-28-planos-em-tokens, decisão 8). Cada crédito é uma linha de
 * `cobranca_tokens_extras` com `origem = 'admin'`; o saldo sai de
 * `fn_saldo_de_tokens`. Sem teto; motivo obrigatório; auditado.
 *
 * Escrita de platform admin (scope full + MFA), 404 com a chave `cobranca`
 * desligada. `organization_id` só do PATH, nunca do corpo.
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
import { lerOrgDoTenant } from "@/lib/cobranca/dono";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

const corpoSchema = z.strictObject({
  quantidade: z
    .number()
    .int()
    .refine((n) => n !== 0, "A quantidade não pode ser zero.")
    .refine((n) => Math.abs(n) <= 1e15, "No máximo 1.000.000.000.000.000 tokens por lançamento."),
  motivo: z.string().trim().min(1, "Informe o motivo.").max(500),
});

type Rota = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, rota: Rota) {
  const { id: tenantId } = await rota.params;
  const supportDenied = await requireSupportWrite(tenantId);
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "cobranca")) || !z.string().uuid().safeParse(tenantId).success) {
    return fail("not_found", "Not found", 404, { requestId });
  }

  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success) {
    return fail("validation_failed", "Informe a quantidade de tokens e o motivo", 422, {
      requestId,
      details: corpo.error.flatten(),
    });
  }

  const org = await lerOrgDoTenant(admin, tenantId);
  if (org === "erro") return fail("internal_error", "Não foi possível ler a empresa", 500, { requestId });
  if (!org) return fail("not_found", "Tenant not found", 404, { requestId });

  const { data: linha, error } = await admin
    .from("cobranca_tokens_extras")
    .insert({
      organization_id: tenantId,
      quantidade: corpo.data.quantidade,
      origem: "admin",
      motivo: corpo.data.motivo,
      criado_por: adminCtx.user.id,
    })
    .select("id")
    .single();
  if (error || !linha) return fail("internal_error", "Não foi possível creditar os tokens", 500, { requestId });

  void audit({
    action: "cobranca.tokens_creditados",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    organizationId: tenantId,
    resourceType: "cobranca_tokens_extras",
    resourceId: (linha as { id: string }).id,
    requestId,
    metadata: { quantidade: corpo.data.quantidade, motivo: corpo.data.motivo },
  });
  return ok({ id: (linha as { id: string }).id, quantidade: corpo.data.quantidade }, { status: 201, requestId });
}
