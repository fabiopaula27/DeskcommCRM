/**
 * POST /api/v1/cobranca/servicos/contratacoes/[id]/sincronizar — a volta do
 * provedor: relê, sob demanda, os pagamentos pendentes desta contratação
 * (migration 9141). Não confia em nada da URL de volta: o estado vem da
 * releitura. Sem audit quando nada mudou; o pagamento que aplica o efeito é
 * auditado em `reconciliarPagamento` (`cobranca.servico_pago`).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { limiteDoProvedorPorOrg } from "@/lib/cobranca/falhas";
import { reconciliarPagamento } from "@/lib/cobranca/servicos/reconciliar";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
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
  if (!(await limiteDoProvedorPorOrg(authz.org.orgId))) {
    return fail("rate_limited", "Muitas tentativas seguidas. Aguarde um minuto e tente de novo.", 429, { requestId, headers: { "Retry-After": "60" } });
  }
  const { data, error } = await admin
    .from("cobranca_servicos_pagamentos")
    .select("id")
    .eq("organization_id", authz.org.orgId)
    .eq("contratacao_id", id)
    .eq("situacao", "pendente");
  if (error) return fail("internal_error", "Não foi possível ler o pagamento.", 500, { requestId });
  const estados: string[] = [];
  for (const { id: pagamentoId } of (data ?? []) as Array<{ id: string }>) {
    try {
      estados.push(await reconciliarPagamento(admin, pagamentoId));
    } catch (e) {
      logger.warn("cobranca.servico_sincronizar_falhou", { requestId, organization_id: authz.org.orgId, erro: e instanceof Error ? e.name : "desconhecido" });
    }
  }
  const { data: contratacao } = await admin
    .from("cobranca_servicos_contratacoes")
    .select("situacao")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (!contratacao) return fail("not_found", "Contratação não encontrada.", 404, { requestId });
  return ok({ id, situacao: (contratacao as { situacao: string }).situacao, pagamentos: estados }, { requestId });
}
