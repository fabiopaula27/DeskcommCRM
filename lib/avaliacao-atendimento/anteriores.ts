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
 * ⚠️ Service role: toda leitura filtra `organization_id`, que vem da sessão.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { inicioDoDia } from "@/lib/agente-do-sistema/regras";
import { fusoDaOrganizacao } from "@/lib/propostas/data-no-fuso";

import { candidatasDoAgente, type Candidata } from "./candidatas";

export const DIAS_MIN = 7;
export const DIAS_MAX = 90;
/** Teto da prévia: acima disto `total` para de crescer (a tela diz "N ou mais"). */
export const TETO_DA_PREVIA = 1000;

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
  cabem_hoje: number;
  limite_diario: number;
  ja_avaliadas: number;
};

function erroDe(r: { error: { message?: string } | null }, onde: string) {
  if (r.error) throw new Error(`avaliar-anteriores: leitura de ${onde} falhou: ${r.error.message ?? "erro"}`);
}

export async function previaDeAnteriores(
  admin: SupabaseClient,
  agente: AgenteParaAnteriores,
  dias: number,
  agora: Date,
): Promise<PreviaDeAnteriores> {
  const orgId = agente.organization_id;
  const candidatas = await candidatasDoAgente(admin, agente as unknown as Record<string, unknown>, agora, {
    dias,
    limite: TETO_DA_PREVIA,
  });

  const desde = inicioDoDia(agora, await fusoDaOrganizacao(admin, orgId)).toISOString();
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

  const minimo = new Date(agora.getTime() - dias * 24 * 3600_000).toISOString();
  const feitas = await admin
    .from("service_evaluations")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("system_agent_id", agente.id)
    .gte("ultima_mensagem_em", minimo);
  erroDe(feitas, "service_evaluations");

  const limite = agente.daily_run_limit;
  const cabem = Math.max(0, limite - (runs.count ?? 0) - (fila.count ?? 0));
  return {
    candidatas,
    total: candidatas.length,
    cabem_hoje: cabem,
    limite_diario: limite,
    ja_avaliadas: feitas.count ?? 0,
  };
}
