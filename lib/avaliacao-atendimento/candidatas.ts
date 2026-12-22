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
  );

  const saida: Candidata[] = [];
  const jaEscolhidas = new Set<string>();
  const minimo = new Date(agora.getTime() - JANELA_MAXIMA_MS).toISOString();

  for (const ag of agentes) {
    if (saida.length >= LIMITE_POR_RODADA) break;
    const orgId = ag.organization_id as string;
    const agentId = ag.id as string;
    const pipelines = (ag.pipeline_ids as string[] | null) ?? [];
    if (pipelines.length === 0) continue;

    const horas = normalizarConfigDeAvaliacao(ag.evaluation_settings).avaliar_apos_horas;
    const maximo = new Date(agora.getTime() - horas * 3600_000).toISOString();

    const convs = ler<Linha>(
      await admin
        .from("conversations")
        .select("id, contact_id, last_message_at")
        .eq("organization_id", orgId)
        .eq("is_group", false)
        .lt("last_message_at", maximo)
        .gt("last_message_at", minimo)
        .order("last_message_at", { ascending: false })
        .limit(LIMITE_POR_RODADA * 4),
      "conversations",
    );
    if (convs.length === 0) continue;

    const contatos = [...new Set(convs.map((c) => c.contact_id as string))];
    const leads = ler<Linha>(
      await admin
        .from("crm_leads")
        .select("contact_id")
        .eq("organization_id", orgId)
        .eq("status", "open")
        .in("pipeline_id", pipelines)
        .in("contact_id", contatos),
      "crm_leads",
    );
    const comLead = new Set(leads.map((l) => l.contact_id as string));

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
    const jobs = ler<Linha>(
      await admin
        .from("job_queue")
        .select("payload")
        .eq("organization_id", orgId)
        .eq("kind", "system_agent_turn")
        .eq("status", "pending"),
      "job_queue",
    );
    const pendentes = new Set(
      jobs
        .map((j) => j.payload as Linha | null)
        .filter((p) => p?.system_agent_id === agentId && p?.modo === "avaliacao")
        .map((p) => p!.conversation_id as string),
    );

    for (const c of convs) {
      if (saida.length >= LIMITE_POR_RODADA) break;
      const convId = c.id as string;
      const contactId = c.contact_id as string | null;
      const ultima = c.last_message_at as string;
      if (!contactId || !comLead.has(contactId) || pendentes.has(convId)) continue;
      const feita = avaliadas.some(
        (e) =>
          e.conversation_id === convId &&
          e.ultima_mensagem_em != null &&
          new Date(e.ultima_mensagem_em as string).getTime() >= new Date(ultima).getTime(),
      );
      if (feita) continue;
      const chave = `${agentId}:${convId}`;
      if (jaEscolhidas.has(chave)) continue;
      jaEscolhidas.add(chave);
      saida.push({ organization_id: orgId, system_agent_id: agentId, conversation_id: convId, contact_id: contactId });
    }
  }
  return saida;
}
