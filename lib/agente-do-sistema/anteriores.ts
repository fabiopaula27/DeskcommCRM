/**
 * "Verificar negócios anteriores" do agente padrão (spec 2026-12-28): prévia,
 * cota do dia e enfileiramento de rodadas retroativas (`system_agent_turn`
 * com `payload.modo = "retroativo"` e `payload.acoes`).
 *
 * Candidatas: conversas não-grupo de contatos com lead aberto nos funis do
 * agente, com `last_message_at` nos últimos N dias, mais novas primeiro, sem
 * job pending/running deste agente para a mesma conversa. A cota usa a régua
 * do executor (`DESFECHOS_QUE_CONTAM_NO_LIMITE` desde a meia-noite no fuso da
 * org) menos os jobs deste agente ainda na fila.
 *
 * Fica em `lib/` porque o Next recusa export extra em `route.ts`.
 * ⚠️ Service role: toda leitura filtra `organization_id`, que vem da sessão.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { enqueueJob, type Queryable } from "@/lib/agent-engine/queue/queue";
import { uuidDeChave } from "@/lib/avaliacao-atendimento/enfileirar";
import { logger } from "@/lib/logger";

import { DESFECHOS_QUE_CONTAM_NO_LIMITE, inicioDoDia } from "./regras";

export { DIAS_MAX, DIAS_MIN } from "@/lib/avaliacao-atendimento/anteriores";
export const TETO_DA_PREVIA = 200;

const DIA_MS = 86_400_000;
const LIMITE_DE_LEADS = 5000;
const PAGINA_DE_LEADS = 1000;
const LOTE_DE_CONTATOS = 150;

export type AgenteRetroativo = {
  id: string;
  organization_id: string;
  pipeline_ids: string[] | null;
  daily_run_limit: number;
};

export type CandidataRetroativa = {
  organization_id: string;
  system_agent_id: string;
  conversation_id: string;
  contact_id: string;
  last_message_at: string;
};

export type CotaDoDia = { cabem_hoje: number; limite_diario: number };

type Linha = Record<string, unknown>;

function ler<T>(r: { data: unknown; error: { message?: string } | null }, onde: string): T[] {
  if (r.error) throw new Error(`verificar-anteriores: leitura de ${onde} falhou: ${r.error.message ?? "erro"}`);
  return (r.data ?? []) as T[];
}

export async function cotaRetroativa(
  admin: SupabaseClient,
  agente: AgenteRetroativo,
  fuso: string,
  agora: Date,
): Promise<CotaDoDia> {
  const orgId = agente.organization_id;
  const runs = await admin
    .from("system_agent_runs")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("system_agent_id", agente.id)
    .in("outcome", [...DESFECHOS_QUE_CONTAM_NO_LIMITE])
    .gte("created_at", inicioDoDia(agora, fuso).toISOString());
  if (runs.error) throw new Error(`verificar-anteriores: leitura de system_agent_runs falhou: ${runs.error.message}`);
  const fila = await admin
    .from("job_queue")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("kind", "system_agent_turn")
    .in("status", ["pending", "running"])
    .eq("payload->>system_agent_id", agente.id);
  if (fila.error) throw new Error(`verificar-anteriores: leitura de job_queue falhou: ${fila.error.message}`);
  const limite = agente.daily_run_limit;
  return { cabem_hoje: Math.max(0, limite - (runs.count ?? 0) - (fila.count ?? 0)), limite_diario: limite };
}

export async function candidatasRetroativas(
  admin: SupabaseClient,
  agente: AgenteRetroativo,
  dias: number,
  agora: Date,
  limite: number,
): Promise<CandidataRetroativa[]> {
  const orgId = agente.organization_id;
  const pipelines = agente.pipeline_ids ?? [];
  if (pipelines.length === 0 || limite <= 0) return [];
  const minimo = new Date(agora.getTime() - dias * DIA_MS).toISOString();

  const leads: Linha[] = [];
  for (let de = 0; de < LIMITE_DE_LEADS; de += PAGINA_DE_LEADS) {
    const pagina = ler<Linha>(
      await admin
        .from("crm_leads")
        .select("contact_id")
        .eq("organization_id", orgId)
        .eq("status", "open")
        .in("pipeline_id", pipelines)
        .order("last_activity_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: true })
        .range(de, de + PAGINA_DE_LEADS - 1),
      "crm_leads",
    );
    leads.push(...pagina);
    if (pagina.length < PAGINA_DE_LEADS) break;
  }
  const contatos = [...new Set(leads.map((l) => l.contact_id as string).filter(Boolean))];
  if (contatos.length === 0) return [];

  const jobs = ler<Linha>(
    await admin
      .from("job_queue")
      .select("payload")
      .eq("organization_id", orgId)
      .eq("kind", "system_agent_turn")
      .in("status", ["pending", "running"])
      .eq("payload->>system_agent_id", agente.id),
    "job_queue",
  );
  const emFila = new Set(jobs.map((j) => (j.payload as Linha | null)?.conversation_id as string));

  const todas: Linha[] = [];
  for (let i = 0; i < contatos.length; i += LOTE_DE_CONTATOS) {
    todas.push(
      ...ler<Linha>(
        await admin
          .from("conversations")
          .select("id, contact_id, last_message_at")
          .eq("organization_id", orgId)
          .eq("is_group", false)
          .in("contact_id", contatos.slice(i, i + LOTE_DE_CONTATOS))
          .gt("last_message_at", minimo)
          .order("last_message_at", { ascending: false })
          .limit(limite + emFila.size),
        "conversations",
      ).filter((c) => !emFila.has(c.id as string)),
    );
  }
  todas.sort(
    (x, y) => String(y.last_message_at).localeCompare(String(x.last_message_at)) || String(x.id).localeCompare(String(y.id)),
  );
  return todas.slice(0, limite).map((c) => ({
    organization_id: orgId,
    system_agent_id: agente.id,
    conversation_id: c.id as string,
    contact_id: c.contact_id as string,
    last_message_at: c.last_message_at as string,
  }));
}

export async function previaRetroativa(
  admin: SupabaseClient,
  agente: AgenteRetroativo,
  dias: number,
  agora: Date,
  fuso: string,
): Promise<{ candidatas: CandidataRetroativa[]; total: number; total_limitado: boolean } & CotaDoDia> {
  const lista = await candidatasRetroativas(admin, agente, dias, agora, TETO_DA_PREVIA);
  const cota = await cotaRetroativa(admin, agente, fuso, agora);
  return { candidatas: lista, total: lista.length, total_limitado: lista.length >= TETO_DA_PREVIA, ...cota };
}

/** Para o POST: a cota PRIMEIRO; só busca `cabem_hoje` (+1 para saber se sobra). Cota zero não varre. */
export async function loteRetroativo(
  admin: SupabaseClient,
  agente: AgenteRetroativo,
  dias: number,
  agora: Date,
  fuso: string,
): Promise<{ lote: CandidataRetroativa[]; ha_mais: boolean; cota: CotaDoDia }> {
  const cota = await cotaRetroativa(admin, agente, fuso, agora);
  if (cota.cabem_hoje <= 0) return { lote: [], ha_mais: false, cota };
  const lista = await candidatasRetroativas(admin, agente, dias, agora, Math.min(cota.cabem_hoje, TETO_DA_PREVIA) + 1);
  return { lote: lista.slice(0, cota.cabem_hoje), ha_mais: lista.length > cota.cabem_hoje, cota };
}

/** `source_event_id`: agente + conversa + última mensagem + dia UTC + "retroativo". */
export function chaveRetroativa(c: CandidataRetroativa, agora: Date): string {
  const dia = agora.toISOString().slice(0, 10);
  return uuidDeChave(`retroativo:${c.system_agent_id}:${c.conversation_id}:${c.last_message_at}:${dia}`);
}

export async function enfileirarRetroativas(
  db: Queryable,
  lote: CandidataRetroativa[],
  acoes: string[],
  requestId: string,
  agora: Date,
): Promise<{ enfileirados: number; falhas: number; repetidos: number }> {
  let enfileirados = 0;
  let falhas = 0;
  let repetidos = 0;
  for (const c of lote) {
    try {
      const r = await enqueueJob(db, c.organization_id, {
        kind: "system_agent_turn",
        leadId: c.contact_id,
        sourceEventId: chaveRetroativa(c, agora),
        payload: {
          system_agent_id: c.system_agent_id,
          conversation_id: c.conversation_id,
          message_id: "retroativo",
          modo: "retroativo",
          acoes,
        },
      });
      if (r?.deduped) repetidos++;
      else enfileirados++;
    } catch (err) {
      falhas++;
      logger.error("[verificar-anteriores] enfileirar falhou", {
        organization_id: c.organization_id,
        conversation_id: c.conversation_id,
        error: err instanceof Error ? err.message : String(err),
        requestId,
      });
    }
  }
  return { enfileirados, falhas, repetidos };
}
