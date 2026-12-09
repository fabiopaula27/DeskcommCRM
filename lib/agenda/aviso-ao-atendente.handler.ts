/**
 * Adapter fino que pluga `aplicaAvisoAoAtendente` (`./aviso-ao-atendente.ts`)
 * no dispatcher do `event_log`. Mesmo desenho do aviso ao dono
 * (`./aviso-de-agendamento.handler.ts`), com as MESMAS dependências de envio
 * (conexão, transporte, anti-ban): duas montagens divergiriam no primeiro campo novo.
 *
 * Consumidor PRÓPRIO, e não um ramo do aviso ao dono: ligar um não pode
 * depender de ligar o outro, e a falha de um não pode adiar o outro.
 *
 * ⚠️ O `status` NUNCA é `error` por estado de mundo — o `catch` é só para
 * defeito de programa.
 */
import type { EventHandler, HandlerResult } from "@/lib/event-log/dispatcher";
import { origemDoDreno } from "@/lib/event-log/origem-do-dreno";
import { createAdminClient } from "@/lib/supabase/admin";

import { AVISO_AO_ATENDENTE_HANDLER_KEY, aplicaAvisoAoAtendente, createSupabaseAvisoAoAtendenteDb } from "./aviso-ao-atendente";
import { criarDepsDoAvisoDeAgendamento } from "./aviso-de-agendamento.handler";
import { EVENTOS_DO_AVISO_DE_AGENDAMENTO } from "./vocabulario-do-aviso-de-agendamento";

export { AVISO_AO_ATENDENTE_HANDLER_KEY };

export const avisoAoAtendenteHandler: EventHandler = {
  key: AVISO_AO_ATENDENTE_HANDLER_KEY,
  naOrgParada: "pula",
  events: [...EVENTOS_DO_AVISO_DE_AGENDAMENTO],
  async handle(row): Promise<HandlerResult> {
    try {
      const base = await criarDepsDoAvisoDeAgendamento();
      const desfecho = await aplicaAvisoAoAtendente(
        { ...base, db: createSupabaseAvisoAoAtendenteDb(createAdminClient(), base.db), origemDoDreno },
        row,
      );
      return {
        consumer_key: AVISO_AO_ATENDENTE_HANDLER_KEY,
        status: desfecho.status,
        ...(desfecho.retry_at ? { retry_at: desfecho.retry_at } : {}),
        detail: desfecho.detail,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { consumer_key: AVISO_AO_ATENDENTE_HANDLER_KEY, status: "error", detail };
    }
  },
};
