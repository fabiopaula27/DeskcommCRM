/**
 * Enfileira avaliações (`system_agent_turn`, `payload.modo = "avaliacao"`) — o
 * MESMO caminho para o cron `avaliar-atendimento` e para a rota "avaliar
 * conversas anteriores". A dedupe (job pending/running da mesma conversa) é
 * feita na seleção, em `candidatas.ts`.
 *
 * Com `dedupeDoDia`, cada job leva um `source_event_id` determinístico
 * (agente + conversa + última mensagem + dia UTC): o índice único
 * `uniq_job_queue_source_event` torna dois pedidos simultâneos UM job. O cron
 * não usa — ele re-tenta erro no mesmo dia, e a chave o impediria.
 */
import { createHash } from "node:crypto";

import { enqueueJob, type Queryable } from "@/lib/agent-engine/queue/queue";
import { logger } from "@/lib/logger";

import type { Candidata } from "./candidatas";

export async function enfileirarAvaliacoes(
  db: Queryable,
  candidatas: Candidata[],
  requestId: string,
  opcoes: { dedupeDoDia?: Date } = {},
): Promise<{ enfileirados: number; falhas: number; repetidos: number }> {
  let enfileirados = 0;
  let falhas = 0;
  let repetidos = 0;
  for (const c of candidatas) {
    try {
      const sourceEventId = opcoes.dedupeDoDia ? chaveDoBotao(c, opcoes.dedupeDoDia) : undefined;
      // `leadId` é a coluna contact_id de job_queue (obrigatória neste kind).
      const r = await enqueueJob(db, c.organization_id, {
        kind: "system_agent_turn",
        leadId: c.contact_id,
        ...(sourceEventId ? { sourceEventId } : {}),
        payload: {
          system_agent_id: c.system_agent_id,
          conversation_id: c.conversation_id,
          message_id: "avaliacao",
          modo: "avaliacao",
        },
      });
      if (r?.deduped) repetidos++;
      else enfileirados++;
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
  return { enfileirados, falhas, repetidos };
}

/** UUID derivado (formato v4-compatível) de agente + conversa + última mensagem + dia UTC. */
export function chaveDoBotao(c: Candidata, agora: Date): string {
  const dia = agora.toISOString().slice(0, 10);
  return uuidDeChave(`avaliacao-anteriores:${c.system_agent_id}:${c.conversation_id}:${c.last_message_at ?? ""}:${dia}`);
}

/** UUID determinístico (formato v4-compatível) a partir de um texto — `source_event_id` dos botões. */
export function uuidDeChave(texto: string): string {
  const h = createHash("sha256").update(texto).digest("hex");
  const v = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${v}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
