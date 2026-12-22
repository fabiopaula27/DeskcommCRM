/**
 * GET/POST /api/v1/cron/avaliar-atendimento — acha conversas paradas de agentes
 * `kind='atendimento'` e enfileira um job `system_agent_turn` de avaliação
 * (`payload.modo = "avaliacao"`) por conversa, no máximo 50 por rodada.
 *
 * A seleção mora em `lib/avaliacao-atendimento/candidatas.ts`; a avaliação em si
 * é feita pelo worker. Cadência: a cada 10 min.
 *
 * Auth: mesmo contrato dos demais crons (Bearer INTERNAL_CRON_SECRET|
 * INTERNAL_SECRET, fail-closed). Audita SÓ quando enfileirou algo —
 * `tests/unit/cron-audita-so-quando-ha-efeito.test.ts`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { enqueueJob } from "@/lib/agent-engine/queue/queue";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { selecionarCandidatas } from "@/lib/avaliacao-atendimento/candidatas";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  let candidatas;
  try {
    candidatas = await selecionarCandidatas(createAdminClient(), new Date());
  } catch (err) {
    logger.error("[avaliar-atendimento] varredura falhou", {
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
    return fail("internal_error", "Failed to scan conversations.", 500, { requestId });
  }

  let enfileirados = 0;
  let falhas = 0;
  for (const c of candidatas) {
    try {
      // `leadId` é a coluna contact_id de job_queue (obrigatória neste kind).
      await enqueueJob(getRequestPool(), c.organization_id, {
        kind: "system_agent_turn",
        leadId: c.contact_id,
        payload: {
          system_agent_id: c.system_agent_id,
          conversation_id: c.conversation_id,
          message_id: "avaliacao",
          modo: "avaliacao",
        },
      });
      enfileirados++;
    } catch (err) {
      falhas++;
      logger.error("[avaliar-atendimento] enfileirar falhou", {
        organization_id: c.organization_id,
        conversation_id: c.conversation_id,
        error: err instanceof Error ? err.message : String(err),
        requestId,
      });
    }
  }

  if (enfileirados > 0) {
    void audit({
      action: "atendimento.avaliacao_enfileirada",
      organizationId: null,
      bypassedRls: true,
      metadata: { enfileirados, falhas },
      requestId,
    });
  }

  return ok({ enfileirados, falhas }, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
