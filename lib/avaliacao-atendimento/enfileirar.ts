/**
 * Enfileira avaliações (`system_agent_turn`, `payload.modo = "avaliacao"`) — o
 * MESMO caminho para o cron `avaliar-atendimento` e para a rota "avaliar
 * conversas anteriores". A dedupe (job pending/running da mesma conversa) é
 * feita na seleção, em `candidatas.ts`.
 */
import { enqueueJob, type Queryable } from "@/lib/agent-engine/queue/queue";
import { logger } from "@/lib/logger";

import type { Candidata } from "./candidatas";

export async function enfileirarAvaliacoes(
  db: Queryable,
  candidatas: Candidata[],
  requestId: string,
): Promise<{ enfileirados: number; falhas: number }> {
  let enfileirados = 0;
  let falhas = 0;
  for (const c of candidatas) {
    try {
      // `leadId` é a coluna contact_id de job_queue (obrigatória neste kind).
      await enqueueJob(db, c.organization_id, {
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
  return { enfileirados, falhas };
}
