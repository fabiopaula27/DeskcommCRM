/**
 * Peças compartilhadas da API REST do agente do sistema
 * (`app/api/v1/ai/system-agents/**`).
 *
 * As tabelas só aceitam escrita do service_role, então toda consulta aqui usa o
 * admin client e filtra `organization_id` — que chega SEMPRE da sessão.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/** Colunas que existem desde a 9127 — o piso quando a 9133 ainda não foi aplicada. */
export const SYSTEM_AGENT_COLUMNS_LEGADO =
  "id, name, enabled, instructions, credential_id, model, pipeline_ids, permissions, read_media, daily_run_limit, created_at, updated_at";

/** Colunas até a 9133 — o piso quando só a 9135 (agente de atendimento) falta. */
export const SYSTEM_AGENT_COLUMNS_9133 = `${SYSTEM_AGENT_COLUMNS_LEGADO}, media_settings`;

export const SYSTEM_AGENT_COLUMNS_9135 = `${SYSTEM_AGENT_COLUMNS_9133}, kind, evaluation_settings`;

/** + `usa_ia_padrao` (migration 9139, "Padrão da organização"). */
export const SYSTEM_AGENT_COLUMNS = `${SYSTEM_AGENT_COLUMNS_9135}, usa_ia_padrao`;

/**
 * Banco sem a migration 9133/9135 (a imagem nova sobe antes do `update.sh` aplicar o
 * baseline): selecionar as colunas novas falha com 42703 (coluna inexistente) e derrubaria a tela do
 * agente. Quem LÊ tenta o conjunto completo e, nesse erro específico, repete com
 * menos colunas — as da 9133 quando o erro aponta só `kind`/`evaluation_settings`,
 * o legado nos demais casos. O que falta no resultado cai no padrão dos leitores
 * (`normalizarMediaSettings`, `normalizarConfigDeAvaliacao`, `kind` ausente = `padrao`).
 * A ESCRITA dessas colunas não tem fallback: falha com erro claro.
 */
export async function lerComFallbackDeColunas<T extends { error: { code?: string; message?: string } | null }>(
  consulta: (colunas: string) => PromiseLike<T>,
): Promise<T> {
  let r = await consulta(SYSTEM_AGENT_COLUMNS);
  // Banco sem a 9139: recua só a coluna dela e segue a escada de antes.
  if (r.error && (r.error.code === "42703" || r.error.code === "PGRST204") && (r.error.message ?? "").includes("usa_ia_padrao")) {
    r = await consulta(SYSTEM_AGENT_COLUMNS_9135);
  }
  const e = r.error;
  if (e && (e.code === "42703" || e.code === "PGRST204")) {
    const msg = e.message ?? "";
    const soAs9135 = !msg.includes("media_settings") && /\b(kind|evaluation_settings)\b/.test(msg);
    if (soAs9135) {
      const r2 = await consulta(SYSTEM_AGENT_COLUMNS_9133);
      const e2 = r2.error;
      if (!(e2 && (e2.code === "42703" || e2.code === "PGRST204"))) return r2;
    }
    return consulta(SYSTEM_AGENT_COLUMNS_LEGADO);
  }
  return r;
}

/**
 * Colunas do histórico. Nenhuma traz texto de mensagem: a tabela não guarda
 * transcrição (só ações e motivo), e a lista é fechada para que uma coluna nova
 * não vaze pela API sem decisão.
 */
export const RUN_COLUMNS =
  "id, system_agent_id, contact_id, lead_id, conversation_id, outcome, actions, reason, input_tokens, output_tokens, cost_usd_micros, created_at";

export const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Referencias = {
  pipeline_ids?: string[];
  credential_id?: string | null;
  permissions?: { produtos_padrao_id?: string | null } | null;
};

/**
 * Confere que os funis e a credencial pertencem à organização. Devolve o nome
 * do campo inválido, `null` quando está tudo certo, ou lança em erro de banco.
 */
export async function referenciaInvalida(
  admin: SupabaseClient,
  organizationId: string,
  refs: Referencias,
): Promise<"pipeline_ids" | "credential_id" | "produtos_padrao_id" | null> {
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
  const padrao = refs.permissions?.produtos_padrao_id;
  if (padrao) {
    const { data, error } = await admin
      .from("catalog_products")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("id", padrao)
      .eq("ativo", true)
      .maybeSingle();
    if (error) throw new Error("falha ao conferir produto padrão");
    if (!data) return "produtos_padrao_id";
  }
  return null;
}

/** Coluna da migration 9133 ausente no banco (42703 do Postgres / PGRST204 do PostgREST). */
export function faltaMigration9133(error: { code?: string } | null | undefined): boolean {
  return !!error && (error.code === "42703" || error.code === "PGRST204");
}

export const MENSAGEM_FALTA_9133 = "Atualize o banco: rode a migration 9133 (agente do sistema v2).";

/** Coluna da migration 9135 (`kind`/`evaluation_settings`) ausente no banco. */
export const MENSAGEM_FALTA_9135 = "Atualize o banco: rode a migration 9135 (agente de atendimento).";
