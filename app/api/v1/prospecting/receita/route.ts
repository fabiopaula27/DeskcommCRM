/**
 * Buscas de prospecção no Sistema Receita (por CNPJ).
 *
 * POST — cria a campanha em rascunho com a busca agendada (não chama a API: o cron importa
 *        aos lotes depois que a campanha é iniciada pela ação `start` de `/api/v1/prospecting`).
 *        Aceita `Idempotency-Key: <uuid>` (vira o `request_id` da campanha).
 * GET  — lista as campanhas `search.origem = 'receita'` da organização.
 *
 * Só sessão (cookie) com papel admin; a organização vem da sessão, nunca do corpo.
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
import { criarBuscaReceita } from "@/lib/prospecting/receita/busca";
import { criarClienteReceita } from "@/lib/prospecting/receita/cliente";
import { atualizarContagemReceita, type ContagemReceita } from "@/lib/prospecting/receita/contagem";
import { buscaReceitaInputSchema } from "@/lib/prospecting/receita/busca-schema";
import { credencialOuFalha, headers } from "./_comum";

export const dynamic = "force-dynamic";

export async function GET() {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "prospecting_receita" });
  if (!authz.ok) return authz.response;
  try {
    const { rows } = await getRequestPool().query(
      "select id,name,status,search_status,search,config,result_count,skipped_count,error,next_send_at,created_at,updated_at from prospecting_campaigns where organization_id=$1 and search->>'origem'='receita' order by created_at desc limit 50",
      [authz.org.orgId],
    );
    return ok(rows, { requestId, headers });
  } catch (error) {
    logger.error("[prospecting.receita] listar buscas falhou", {
      error: error instanceof Error ? error.message : String(error),
      requestId,
    });
    return fail("internal_error", "Não foi possível listar as buscas.", 500, {
      requestId,
      headers,
    });
  }
}

export async function POST(req: NextRequest) {
  const support = await requireSupportWrite();
  if (support) return support;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "prospecting_receita" });
  if (!authz.ok) return authz.response;
  const org = authz.org.orgId;

  const chave = req.headers.get("Idempotency-Key");
  if (chave !== null && !z.string().uuid().safeParse(chave).success)
    return fail("validation_failed", "Idempotency-Key precisa ser um UUID.", 422, {
      requestId,
      headers,
    });

  const parsed = buscaReceitaInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return fail(
      "validation_failed",
      "Confira os filtros, o agendamento e o enriquecimento da busca.",
      422,
      {
        requestId,
        headers,
        details: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
    );

  const cred = await credencialOuFalha(org, requestId);
  if (!cred.ok) return cred.falha;

  try {
    const { campaign: campanha, repetida } = await criarBuscaReceita(
      getRequestPool(),
      org,
      chave ?? randomUUID(),
      authz.user.id,
      parsed.data,
    );
    // Repetição idempotente (mesma Idempotency-Key) não audita de novo.
    if (!repetida)
      await audit({
      action: "prospecting.changed",
      organizationId: org,
      actorUserId: authz.user.id,
      resourceType: "prospecting",
      resourceId: campanha.id,
      requestId,
      metadata: {
        operation: "receita_busca_criada",
        limite_diario: parsed.data.agendamento.limite_diario,
        semanas: parsed.data.agendamento.semanas,
        enriquecimento: parsed.data.enriquecimento,
      },
    });
    // Contagem aproximada: falha (API antiga sem a rota, rede) vira null e nunca impede
    // salvar — a campanha já está gravada. Passou de 4s: segue em segundo plano.
    let contagem: ContagemReceita | null = null;
    try {
      contagem = await atualizarContagemReceita(
        getRequestPool(),
        org,
        campanha.id,
        parsed.data.filtros,
        criarClienteReceita(cred.cfg),
      );
    } catch (e) {
      logger.warn("[prospecting.receita] gravar contagem falhou", {
        error: e instanceof Error ? e.message : String(e),
        requestId,
      });
    }
    return ok(
      {
        contagem,
        campaign_id: campanha.id,
        name: campanha.name,
        status: campanha.status,
        search: campanha.search,
      },
      { requestId, headers, status: 201 },
    );
  } catch (error) {
    logger.error("[prospecting.receita] criar busca falhou", {
      error: error instanceof Error ? error.message : String(error),
      requestId,
    });
    return fail(
      "prospecting_unavailable",
      "Não foi possível criar a busca. Tente novamente.",
      500,
      {
        requestId,
        headers,
      },
    );
  }
}
