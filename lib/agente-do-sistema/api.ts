/**
 * Peças compartilhadas da API REST do agente do sistema
 * (`app/api/v1/ai/system-agents/**`).
 *
 * As tabelas só aceitam escrita do service_role, então toda consulta aqui usa o
 * admin client e filtra `organization_id` — que chega SEMPRE da sessão.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export const SYSTEM_AGENT_COLUMNS =
  "id, name, enabled, instructions, credential_id, model, pipeline_ids, permissions, read_media, daily_run_limit, created_at, updated_at";

/**
 * Colunas do histórico. Nenhuma traz texto de mensagem: a tabela não guarda
 * transcrição (só ações e motivo), e a lista é fechada para que uma coluna nova
 * não vaze pela API sem decisão.
 */
export const RUN_COLUMNS =
  "id, system_agent_id, contact_id, lead_id, conversation_id, outcome, actions, reason, input_tokens, output_tokens, cost_usd_micros, created_at";

export const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Referencias = { pipeline_ids?: string[]; credential_id?: string | null };

/**
 * Confere que os funis e a credencial pertencem à organização. Devolve o nome
 * do campo inválido, `null` quando está tudo certo, ou lança em erro de banco.
 */
export async function referenciaInvalida(
  admin: SupabaseClient,
  organizationId: string,
  refs: Referencias,
): Promise<"pipeline_ids" | "credential_id" | null> {
  const ids = [...new Set(refs.pipeline_ids ?? [])];
  if (ids.length > 0) {
    const { data, error } = await admin
      .from("crm_pipelines")
      .select("id")
      .eq("organization_id", organizationId)
      .in("id", ids);
    if (error) throw new Error("falha ao conferir funis");
    if ((data ?? []).length !== ids.length) return "pipeline_ids";
  }
  if (refs.credential_id) {
    const { data, error } = await admin
      .from("ai_provider_credentials")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("id", refs.credential_id)
      .maybeSingle();
    if (error) throw new Error("falha ao conferir credencial");
    if (!data) return "credential_id";
  }
  return null;
}
