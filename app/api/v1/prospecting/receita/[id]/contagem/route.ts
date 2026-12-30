/**
 * POST /api/v1/prospecting/receita/:id/contagem — "Atualizar contagem".
 * Pergunta à API da Receita quantas empresas os filtros da busca alcançam (≈, sem consumir
 * créditos) e grava em `search.contagem`. API fora ou antiga (404): 200 com `contagem: null`.
 * Só sessão com papel admin; a organização vem da sessão, nunca do corpo.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { criarClienteReceita } from "@/lib/prospecting/receita/cliente";
import { atualizarContagemReceita } from "@/lib/prospecting/receita/contagem";
import { filtrosReceitaSchema } from "@/lib/prospecting/receita/filtros";
import { credencialOuFalha, headers } from "../../_comum";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Aqui a pessoa pediu o número: espera além dos 35s do cliente HTTP. */
const PRAZO_DO_BOTAO_MS = 36_000;

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const support = await requireSupportWrite();
  if (support) return support;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "prospecting_receita" });
  if (!authz.ok) return authz.response;
  const org = authz.org.orgId;
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success)
    return fail("not_found", "Busca não encontrada.", 404, { requestId, headers });

  try {
    const pool = getRequestPool();
    const { rows } = await pool.query<{ id: string; search: { filtros?: unknown } }>(
      "select id,search from prospecting_campaigns where organization_id=$1 and id=$2 and search->>'origem'='receita'",
      [org, id],
    );
    if (!rows[0]) return fail("not_found", "Busca não encontrada.", 404, { requestId, headers });
    const filtros = filtrosReceitaSchema.safeParse(rows[0].search.filtros ?? {});
    if (!filtros.success) return ok({ contagem: null }, { requestId, headers });

    const cred = await credencialOuFalha(org, requestId);
    if (!cred.ok) return cred.falha;
    const contagem = await atualizarContagemReceita(
      pool,
      org,
      id,
      filtros.data,
      criarClienteReceita(cred.cfg),
      new Date(),
      PRAZO_DO_BOTAO_MS,
    );
    if (contagem)
      await audit({
        action: "prospecting.changed",
        organizationId: org,
        actorUserId: authz.user.id,
        resourceType: "prospecting",
        resourceId: id,
        requestId,
        metadata: { operation: "receita_contagem_atualizada", total: contagem.total },
      });
    return ok({ contagem }, { requestId, headers });
  } catch (error) {
    logger.error("[prospecting.receita] atualizar contagem falhou", {
      error: error instanceof Error ? error.message : String(error),
      requestId,
    });
    return fail("internal_error", "Não foi possível atualizar a contagem.", 500, { requestId, headers });
  }
}
