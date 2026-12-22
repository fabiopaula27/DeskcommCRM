/**
 * GET/POST /api/v1/cron/avaliar-atendimento — o agente do sistema avalia a
 * qualidade do atendimento das conversas paradas e deixa a nota (0–10) e um
 * comentário curto na linha do tempo do lead. NUNCA fala com o cliente.
 *
 * A regra (quem é avaliado, limite diário, prompt, validação) mora em
 * `lib/agente-do-sistema/avaliacao.ts`; aqui só há borda: auth, as portas de
 * produção do turno do agente e a auditoria.
 *
 * Cadência: 10 em 10 minutos; no máximo `MAX_AVALIACOES_POR_AGENTE` conversas
 * por agente por rodada.
 *
 * Auth: mesmo contrato dos demais crons (Bearer INTERNAL_CRON_SECRET|
 * INTERNAL_SECRET, fail-closed). Audita SÓ quando alguma conversa foi avaliada
 * — `tests/unit/cron-audita-so-quando-ha-efeito.test.ts`. Banco sem a migration
 * 9133 responde 200 sem efeito.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { criarPortasDoTurno } from "@/lib/agent-engine/agent/system-agent-turn";
import { requestTurnDeps } from "@/lib/agent-engine/agent/request-deps";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { processarAvaliacoes } from "@/lib/agente-do-sistema/avaliacao";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  let rodada;
  try {
    const pool = getRequestPool();
    const deps = requestTurnDeps();
    rodada = await processarAvaliacoes({
      pool,
      portas: criarPortasDoTurno(pool, deps),
      log: { warn: (m, f) => logger.warn(m, f), error: (m, f) => logger.error(m, f) },
    });
  } catch (err) {
    logger.error("[avaliar-atendimento] rodada falhou", {
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
    return fail("internal_error", "Failed to evaluate conversations.", 500, { requestId });
  }

  // Rodada em que ninguém foi avaliado não é mutação e não ocupa linha de auditoria.
  if (rodada.avaliadas > 0) {
    void audit({
      action: "system_agent.service_evaluation",
      organizationId: null,
      bypassedRls: true,
      metadata: { ...rodada },
      requestId,
    });
  }

  return ok(rodada, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
