/**
 * "Avaliar conversas anteriores" (spec 2026-12-23): prévia e cota do botão.
 *
 * As candidatas são as MESMAS do cron (`candidatasDoAgente`, com a janela do
 * botão no lugar de `janela_dias`) — já excluem a conversa avaliada desde a
 * última mensagem, a com 3 erros e a que já tem job pending/running. A cota
 * do dia usa a régua do executor: `daily_run_limit` menos as execuções
 * `avaliou`/`erro` desde a meia-noite no fuso da organização, menos os jobs de
 * avaliação deste agente ainda na fila (senão dois cliques passariam do teto).
 *
 * O fuso vem de quem chama, resolvido pelo MESMO helper do executor
 * (`lib/agent-engine/agent/fuso-da-org.ts`) — senão "hoje" divergiria.
 *
 * ⚠️ Service role: toda leitura filtra `organization_id`, que vem da sessão.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { inicioDoDia } from "@/lib/agente-do-sistema/regras";

import { candidatasDoAgente, type Candidata } from "./candidatas";

export const DIAS_MIN = 7;
export const DIAS_MAX = 90;
/** Teto da prévia: acima disto `total` para de crescer e `total_limitado` vira true (a tela diz "200+"). */
export const TETO_DA_PREVIA = 200;

export type AgenteParaAnteriores = {
  id: string;
  organization_id: string;
  pipeline_ids: string[] | null;
  evaluation_settings: unknown;
  daily_run_limit: number;
};

export type PreviaDeAnteriores = {
  candidatas: Candidata[];
  total: number;
  total_limitado: boolean;
  cabem_hoje: number;
  limite_diario: number;
  ja_avaliadas: number;
};

function erroDe(r: { error: { message?: string } | null }, onde: string) {
  if (r.error) throw new Error(`avaliar-anteriores: leitura de ${onde} falhou: ${r.error.message ?? "erro"}`);
}

export type CotaDoDia = { cabem_hoje: number; limite_diario: number };

/** `daily_run_limit` − execuções avaliou/erro desde a meia-noite (fuso da org) − jobs de avaliação na fila. */
export async function cotaDoDia(
  admin: SupabaseClient,
  agente: AgenteParaAnteriores,
  fuso: string,
  agora: Date,
): Promise<CotaDoDia> {
  const orgId = agente.organization_id;
  const desde = inicioDoDia(agora, fuso).toISOString();
  const runs = await admin
    .from("system_agent_runs")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("system_agent_id", agente.id)
    .in("outcome", ["avaliou", "erro"])
    .gte("created_at", desde);
  erroDe(runs, "system_agent_runs");

  const fila = await admin
    .from("job_queue")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("kind", "system_agent_turn")
    .in("status", ["pending", "running"])
    .eq("payload->>modo", "avaliacao")
    .eq("payload->>system_agent_id", agente.id);
  erroDe(fila, "job_queue");

  const limite = agente.daily_run_limit;
  return { cabem_hoje: Math.max(0, limite - (runs.count ?? 0) - (fila.count ?? 0)), limite_diario: limite };
}

function candidatas(admin: SupabaseClient, agente: AgenteParaAnteriores, dias: number, agora: Date, limite: number) {
  return candidatasDoAgente(admin, agente as unknown as Record<string, unknown>, agora, { dias, limite });
}

export async function previaDeAnteriores(
  admin: SupabaseClient,
  agente: AgenteParaAnteriores,
  dias: number,
  agora: Date,
  fuso: string,
): Promise<PreviaDeAnteriores> {
  const orgId = agente.organization_id;
  const lista = await candidatas(admin, agente, dias, agora, TETO_DA_PREVIA);
  const cota = await cotaDoDia(admin, agente, fuso, agora);

  const minimo = new Date(agora.getTime() - dias * 24 * 3600_000).toISOString();
  const feitas = await admin
    .from("service_evaluations")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("system_agent_id", agente.id)
    .gte("ultima_mensagem_em", minimo);
  erroDe(feitas, "service_evaluations");

  return {
    candidatas: lista,
    total: lista.length,
    total_limitado: lista.length >= TETO_DA_PREVIA,
    ...cota,
    ja_avaliadas: feitas.count ?? 0,
  };
}

/**
 * Para o POST: a cota PRIMEIRO; só busca `cabem_hoje` candidatas (+1 para saber
 * se sobra alguma). Cota zero não varre nada.
 */
export async function loteParaEnfileirar(
  admin: SupabaseClient,
  agente: AgenteParaAnteriores,
  dias: number,
  agora: Date,
  fuso: string,
): Promise<{ lote: Candidata[]; ha_mais: boolean; cota: CotaDoDia }> {
  const cota = await cotaDoDia(admin, agente, fuso, agora);
  if (cota.cabem_hoje <= 0) return { lote: [], ha_mais: false, cota };
  const lista = await candidatas(admin, agente, dias, agora, cota.cabem_hoje + 1);
  return { lote: lista.slice(0, cota.cabem_hoje), ha_mais: lista.length > cota.cabem_hoje, cota };
}
