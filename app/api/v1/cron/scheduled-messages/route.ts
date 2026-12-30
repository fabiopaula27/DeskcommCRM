/**
 * GET/POST /api/v1/cron/scheduled-messages — envia as mensagens agendadas vencidas.
 *
 * O corpo mora em `lib/mensagem-agendada/enviar-vencidas.ts` (reivindicação por
 * CAS, porta de saída do Inbox, falha → aviso na Central, sem retentativa).
 * Agendado 1×/min no `scheduler` (`docker/scheduler/entrypoint.sh`).
 *
 * Auth: mesmo contrato dos demais crons (Bearer INTERNAL_CRON_SECRET|
 * INTERNAL_SECRET, fail-closed). Rodada que não enviou nem falhou nada não é
 * mutação e não audita.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { espacarEnvio } from "@/lib/automation/throttle";
import { logger } from "@/lib/logger";
import { enviarAgendadasVencidas } from "@/lib/mensagem-agendada/enviar-vencidas";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  try {
    const resultado = await enviarAgendadasVencidas(
      {
        admin,
        espacar: espacarEnvio,
        enviar: async (organizationId, userId, input, reqId) =>
          sendMessageHandler(
            admin,
            { organization_id: organizationId, actor: { type: "user", id: userId }, requestId: reqId },
            input as Parameters<typeof sendMessageHandler>[2],
          ),
      },
      requestId,
    );

    if (resultado.enviadas + resultado.falhas + resultado.interrompidas > 0) {
      void audit({
        action: "scheduled_message.cron_run",
        organizationId: null,
        bypassedRls: true,
        metadata: { ...resultado },
        requestId,
      });
    }
    return ok(resultado, { requestId });
  } catch (err) {
    logger.error("[scheduled-messages] rodada falhou", {
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
    return fail("internal_error", "Scheduled messages run failed.", 500, { requestId });
  }
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
