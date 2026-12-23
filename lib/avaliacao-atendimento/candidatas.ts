/**
 * Quem o cron `avaliar-atendimento` enfileira: conversas paradas, de agentes
 * `kind='atendimento'` ligados, ainda não avaliadas desde a última mensagem.
 *
 * Fica em `lib/` (e não na rota) porque o Next recusa export extra em
 * `route.ts`. Toda consulta filtra `organization_id`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { idsDeOrgsParadas } from "@/lib/organizacao/operante";

import { normalizarConfigDeAvaliacao } from "./config";
import { LIMITE_DE_ERROS_POR_CONVERSA } from "./executar";

export const LIMITE_POR_RODADA = 50;
const DIA_MS = 24 * 3600_000;
const LOTE_DE_CONTATOS = 150;
const LIMITE_DE_LEADS = 5000;
const PAGINA_DE_LEADS = 1000;
const LOTE_DE_IDS = 100;
/**
 * O executor grava `ultima_mensagem_em` = max(messages.sent_at) das mensagens
 * inbound/outbound que não são reação; `conversations.last_message_at` pode
 * divergir por segundos, ou ficar bem mais novo se o último evento foi uma
 * reação. Defesas, em camadas: (1) tolerância de 5 s; (2) se a avaliação existe
 * mas parece velha, confere a última mensagem REAL no banco (a mesma régua do
 * executor); (3) rede de segurança: run `avaliou`/`nada_a_fazer` criado
 * depois da última mensagem exclui, e `erro` só exclui a partir de
 * LIMITE_DE_ERROS_POR_CONVERSA (um erro transitório não pode ser permanente) —
 * sem isso a divergência reenfileiraria para sempre. `pulado:limite_diario`
 * de hoje (UTC) também exclui: o agente já bateu o teto do dia.
 */
const TOLERANCIA_MS = 5_000;

export type Candidata = {
  organization_id: string;
  system_agent_id: string;
  conversation_id: string;
  contact_id: string;
  /** Estado da conversa quando foi escolhida — compõe a chave de dedupe do botão. */
  last_message_at?: string;
};

type Linha = Record<string, unknown>;

function ler<T>(r: { data: unknown; error: { message?: string } | null }, onde: string): T[] {
  if (r.error) throw new Error(`avaliar-atendimento: leitura de ${onde} falhou: ${r.error.message ?? "erro"}`);
  return (r.data ?? []) as T[];
}

export async function selecionarCandidatas(admin: SupabaseClient, agora: Date): Promise<Candidata[]> {
  // Organização suspensa/redigida/arquivada não gasta IA: nunca entra na varredura.
  const paradas = new Set(await idsDeOrgsParadas(admin));
  const agentes = ler<Linha>(
    await admin
      .from("system_agents")
      .select("id, organization_id, pipeline_ids, evaluation_settings")
      .eq("kind", "atendimento")
      .eq("enabled", true),
    "system_agents",
  )
    .filter((a) => !paradas.has(a.organization_id as string))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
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

export type OpcoesDoAgente = {
  /** Janela em dias; ausente = `janela_dias` da configuração do agente. */
  dias?: number;
  /** Teto de candidatas devolvidas; ausente = LIMITE_POR_RODADA. */
  limite?: number;
};

/**
 * As candidatas de UM agente (linha com id, organization_id, pipeline_ids,
 * evaluation_settings). Usada pelo cron e pela rota "avaliar conversas
 * anteriores" — a mesma régua de exclusão nos dois.
 */
export async function candidatasDoAgente(
  admin: SupabaseClient,
  ag: Linha,
  agora: Date,
  opcoes: OpcoesDoAgente = {},
): Promise<Candidata[]> {
  const orgId = ag.organization_id as string;
  const agentId = ag.id as string;
  const pipelines = (ag.pipeline_ids as string[] | null) ?? [];
  if (pipelines.length === 0) return [];
  const teto = opcoes.limite ?? LIMITE_POR_RODADA;

  const config = normalizarConfigDeAvaliacao(ag.evaluation_settings);
  const horas = config.avaliar_apos_horas;
  const dias = opcoes.dias ?? config.janela_dias;
  const maximo = new Date(agora.getTime() - horas * 3600_000).toISOString();
  const minimo = new Date(agora.getTime() - dias * DIA_MS).toISOString();
  const inicioDoDiaUtc = Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate());

  // O filtro de lead entra ANTES do limite de conversas: conversa sem lead
  // aberto no funil do agente nunca ocupa a janela.
  // Ordem determinística + paginação até o teto: o que cai fora do teto é o
  // lead mais antigo em atividade, não um conjunto arbitrário.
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

  // Junta as conversas de TODOS os lotes de contatos e ordena globalmente (mais
  // nova primeiro) antes do teto: com janela de 30–90 dias, uma conversa nova
  // num lote tardio não pode perder para uma velha do primeiro lote.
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
          .lt("last_message_at", maximo)
          .gt("last_message_at", minimo)
          .order("last_message_at", { ascending: false })
          .limit(teto * 4),
        "conversations",
      ).filter((c) => !emFila.has(c.id as string)),
    );
  }
  todas.sort((x, y) => String(y.last_message_at).localeCompare(String(x.last_message_at)) || String(x.id).localeCompare(String(y.id)));

  const saida: Candidata[] = [];
  for (let k0 = 0; k0 < todas.length && saida.length < teto; k0 += LOTE_DE_IDS) {
    const convs = todas.slice(k0, k0 + LOTE_DE_IDS);
    const ids = convs.map((c) => c.id as string);
    const avaliadas: Linha[] = [];
    const recusas: Linha[] = [];
    {
      const fatia = ids;
      avaliadas.push(
        ...ler<Linha>(
          await admin
            .from("service_evaluations")
            .select("conversation_id, ultima_mensagem_em")
            .eq("organization_id", orgId)
            .eq("system_agent_id", agentId)
            .in("conversation_id", fatia),
          "service_evaluations",
        ),
      );
      recusas.push(
        ...ler<Linha>(
          await admin
            .from("system_agent_runs")
            .select("conversation_id, created_at, outcome")
            .eq("organization_id", orgId)
            .eq("system_agent_id", agentId)
            .in("outcome", ["avaliou", "nada_a_fazer", "erro", "pulado:limite_diario"])
            .in("conversation_id", fatia),
          "system_agent_runs",
        ),
      );
    }

    for (const c of convs) {
      if (saida.length >= teto) break;
      const convId = c.id as string;
      const ultima = new Date(c.last_message_at as string).getTime();
      const feitas = avaliadas.filter((e) => e.conversation_id === convId && e.ultima_mensagem_em != null);
      const ultimaAvaliada = feitas.reduce((m, e) => Math.max(m, new Date(e.ultima_mensagem_em as string).getTime()), -Infinity);
      let avaliada = feitas.length > 0 && ultimaAvaliada >= ultima - TOLERANCIA_MS;
      if (!avaliada && feitas.length > 0) {
        // Avaliação existe mas parece velha: pode ser só reação/evento que mexeu em last_message_at.
        const real = await ultimaMensagemReal(admin, orgId, convId);
        avaliada = real != null && ultimaAvaliada >= real - TOLERANCIA_MS;
      }
      // Recusada (sem equipe, sem lead): só volta com mensagem nova. Erro: só depois de
      // LIMITE_DE_ERROS_POR_CONVERSA tentativas. Limite diário: o dia UTC todo.
      const runsDaConversa = recusas.filter((r) => r.conversation_id === convId);
      const depoisDaUltima = (r: Linha) => new Date(r.created_at as string).getTime() >= ultima;
      const recusada =
        runsDaConversa.some((r) => (r.outcome === "avaliou" || r.outcome === "nada_a_fazer") && depoisDaUltima(r)) ||
        runsDaConversa.filter((r) => r.outcome === "erro" && depoisDaUltima(r)).length >= LIMITE_DE_ERROS_POR_CONVERSA ||
        runsDaConversa.some((r) => r.outcome === "pulado:limite_diario" && new Date(r.created_at as string).getTime() >= inicioDoDiaUtc);
      if (avaliada || recusada) continue;
      saida.push({
        organization_id: orgId,
        system_agent_id: agentId,
        conversation_id: convId,
        contact_id: c.contact_id as string,
        last_message_at: c.last_message_at as string,
      });
    }
  }
  return saida;
}

/** Mesma régua do executor: inbound/outbound que não é reação. */
async function ultimaMensagemReal(admin: SupabaseClient, orgId: string, conversationId: string): Promise<number | null> {
  const linhas = ler<Linha>(
    await admin
      .from("messages")
      .select("sent_at")
      .eq("organization_id", orgId)
      .eq("conversation_id", conversationId)
      .in("direction", ["inbound", "outbound"])
      .neq("type", "reaction")
      .order("sent_at", { ascending: false })
      .limit(1),
    "messages",
  );
  const t = linhas[0]?.sent_at;
  return t ? new Date(t as string).getTime() : null;
}
