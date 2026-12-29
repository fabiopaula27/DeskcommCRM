/**
 * Em que etapa o negócio ENTROU, segundo o evento — `lead.stage_changed` ou
 * `lead.created` (o negócio que nasce numa etapa com regra também a "entra").
 *
 * `lead.created` carrega `stage_id` no payload em toda porta que o emite
 * (`_handler.ts` e `fn_nascimento_do_lead…` no baseline); quando falta, a
 * etapa é relida de `crm_leads`, SEMPRE filtrada pela organização do evento.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { EventRow } from "@/lib/event-log/dispatcher";

export const EVENTOS_DE_ENTRADA_NA_ETAPA = ["lead.stage_changed", "lead.created"] as const;

export async function etapaDoEvento(
  admin: SupabaseClient,
  row: EventRow,
): Promise<string | null> {
  if (row.event_type === "lead.stage_changed") {
    const id = z.uuid().safeParse(row.payload.to_stage_id);
    return id.success ? id.data : null;
  }
  if (row.event_type !== "lead.created" || !row.entity_id) return null;
  const doPayload = z.uuid().safeParse(row.payload.stage_id);
  if (doPayload.success) return doPayload.data;
  const { data, error } = await admin
    .from("crm_leads")
    .select("stage_id")
    .eq("organization_id", row.organization_id)
    .eq("id", row.entity_id)
    .maybeSingle();
  if (error) throw error;
  const id = z.uuid().safeParse((data as { stage_id?: unknown } | null)?.stage_id);
  return id.success ? id.data : null;
}

/**
 * O pedido de envio de nascimento que nunca saiu
 * (`ad_conversion.birth_backfill_requested`, `nascimentos-nao-enviados.ts`)
 * vira o `lead.created` original: etapa e momento do NASCIMENTO, do payload.
 * Qualquer outro evento passa intacto. Payload sem etapa/momento válidos vira
 * `lead.created` sem data — o consumidor ignora (`sem_etapa_ou_data`).
 */
export function comoNascimento(row: EventRow): EventRow {
  if (row.event_type !== "ad_conversion.birth_backfill_requested") return row;
  const etapa = z.uuid().safeParse(row.payload.stage_id);
  const quando = z.iso.datetime({ offset: true }).safeParse(row.payload.occurred_at);
  return {
    ...row,
    event_type: "lead.created",
    payload: etapa.success ? { stage_id: etapa.data } : {},
    created_at: quando.success ? quando.data : undefined,
  };
}
