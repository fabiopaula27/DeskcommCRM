/**
 * Quem o cron `avaliar-atendimento` enfileira: conversas paradas, de agentes
 * `kind='atendimento'` ligados, ainda não avaliadas desde a última mensagem.
 *
 * Fica em `lib/` (e não na rota) porque o Next recusa export extra em
 * `route.ts`. Toda consulta filtra `organization_id`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { normalizarConfigDeAvaliacao } from "./config";

export const LIMITE_POR_RODADA = 50;
const JANELA_MAXIMA_MS = 7 * 24 * 3600_000;
const LOTE_DE_CONTATOS = 150;
const LIMITE_DE_LEADS = 5000;
/**
 * O executor grava `ultima_mensagem_em` = max(messages.sent_at) das mensagens
 * inbound/outbound que não são reação; `conversations.last_message_at` vem de
 * outra coluna/gatilho e pode divergir por segundos (ou ser mais novo, se a
 * última coisa foi uma reação). Daí a tolerância aqui e, como rede de
 * segurança, a exclusão por `system_agent_runs` (nada_a_fazer/erro depois da
 * última mensagem) — sem ela a divergência reenfileiraria para sempre.
 */
const TOLERANCIA_MS = 5_000;

export type Candidata = {
  organization_id: string;
  system_agent_id: string;
  conversation_id: string;
  contact_id: string;
};

type Linha = Record<string, unknown>;

function ler<T>(r: { data: unknown; error: { message?: string } | null }, onde: string): T[] {
  if (r.error) throw new Error(`avaliar-atendimento: leitura de ${onde} falhou: ${r.error.message ?? "erro"}`);
  return (r.data ?? []) as T[];
}

export async function selecionarCandidatas(admin: SupabaseClient, agora: Date): Promise<Candidata[]> {
  const agentes = ler<Linha>(
    await admin
      .from("system_agents")
      .select("id, organization_id, pipeline_ids, evaluation_settings")
      .eq("kind", "atendimento")
      .eq("enabled", true),
    "system_agents",
  ).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (agentes.length === 0) return [];

  // Cada agente junta até o teto da rodada; a divisão justa vem depois.
  const porAgente: Candidata[][] = [];
  for (const ag of agentes) porAgente.push(await candidatasDoAgente(admin, ag, agora));

  const cota = Math.ceil(LIMITE_POR_RODADA / agentes.length);
  const saida: Candidata[] = [];
  const sobras: Candidata[][] = [];
  for (const lista of porAgente) {
    saida.push(...lista.slice(0, cota));
    sobras.push(lista.slice(cota));
  }
  for (let i = 0; saida.length < LIMITE_POR_RODADA && sobras.some((l) => i < l.length); i++) {
    for (const l of sobras) {
      if (i < l.length && saida.length < LIMITE_POR_RODADA) saida.push(l[i]!);
    }
  }
  return saida.slice(0, LIMITE_POR_RODADA);
}

async function candidatasDoAgente(admin: SupabaseClient, ag: Linha, agora: Date): Promise<Candidata[]> {
  const orgId = ag.organization_id as string;
  const agentId = ag.id as string;
  const pipelines = (ag.pipeline_ids as string[] | null) ?? [];
  if (pipelines.length === 0) return [];

  const horas = normalizarConfigDeAvaliacao(ag.evaluation_settings).avaliar_apos_horas;
  const maximo = new Date(agora.getTime() - horas * 3600_000).toISOString();
  const minimo = new Date(agora.getTime() - JANELA_MAXIMA_MS).toISOString();

  // O filtro de lead entra ANTES do limite de conversas: conversa sem lead
  // aberto no funil do agente nunca ocupa a janela.
  const leads = ler<Linha>(
    await admin
      .from("crm_leads")
      .select("contact_id")
      .eq("organization_id", orgId)
      .eq("status", "open")
      .in("pipeline_id", pipelines)
      .limit(LIMITE_DE_LEADS),
    "crm_leads",
  );
  const contatos = [...new Set(leads.map((l) => l.contact_id as string).filter(Boolean))];

  const jobs = ler<Linha>(
    await admin
      .from("job_queue")
      .select("payload")
      .eq("organization_id", orgId)
      .eq("kind", "system_agent_turn")
      .in("status", ["pending", "running"])
      .eq("payload->>modo", "avaliacao")
      .eq("payload->>system_agent_id", agentId),
    "job_queue",
  );
  const emFila = new Set(jobs.map((j) => (j.payload as Linha | null)?.conversation_id as string));

  const saida: Candidata[] = [];
  for (let i = 0; i < contatos.length && saida.length < LIMITE_POR_RODADA; i += LOTE_DE_CONTATOS) {
    const convs = ler<Linha>(
      await admin
        .from("conversations")
        .select("id, contact_id, last_message_at")
        .eq("organization_id", orgId)
        .eq("is_group", false)
        .in("contact_id", contatos.slice(i, i + LOTE_DE_CONTATOS))
        .lt("last_message_at", maximo)
        .gt("last_message_at", minimo)
        .order("last_message_at", { ascending: false })
        .limit(LIMITE_POR_RODADA * 4),
      "conversations",
    ).filter((c) => !emFila.has(c.id as string));
    if (convs.length === 0) continue;

    const ids = convs.map((c) => c.id as string);
    const avaliadas = ler<Linha>(
      await admin
        .from("service_evaluations")
        .select("conversation_id, ultima_mensagem_em")
        .eq("organization_id", orgId)
        .eq("system_agent_id", agentId)
        .in("conversation_id", ids),
      "service_evaluations",
    );
    const recusas = ler<Linha>(
      await admin
        .from("system_agent_runs")
        .select("conversation_id, created_at")
        .eq("organization_id", orgId)
        .eq("system_agent_id", agentId)
        .in("outcome", ["nada_a_fazer", "erro"])
        .in("conversation_id", ids),
      "system_agent_runs",
    );

    for (const c of convs) {
      if (saida.length >= LIMITE_POR_RODADA) break;
      const convId = c.id as string;
      const ultima = new Date(c.last_message_at as string).getTime();
      const avaliada = avaliadas.some(
        (e) =>
          e.conversation_id === convId &&
          e.ultima_mensagem_em != null &&
          new Date(e.ultima_mensagem_em as string).getTime() >= ultima - TOLERANCIA_MS,
      );
      // Recusada (sem equipe, sem lead, erro): só volta com mensagem nova.
      const recusada = recusas.some(
        (r) => r.conversation_id === convId && new Date(r.created_at as string).getTime() >= ultima,
      );
      if (avaliada || recusada) continue;
      saida.push({
        organization_id: orgId,
        system_agent_id: agentId,
        conversation_id: convId,
        contact_id: c.contact_id as string,
      });
    }
  }
  return saida;
}
