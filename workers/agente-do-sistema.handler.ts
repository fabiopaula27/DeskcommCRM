/**
 * Agente do sistema — enfileira o turno na mensagem recebida.
 *
 * Para cada `message.received`, um job `system_agent_turn` por (agente ligado,
 * contato), com `run_after = agora + 60 s` (debounce). Rajada de mensagens não
 * multiplica jobs: se já há um `pending` do mesmo agente para o mesmo contato,
 * nada novo entra — o turno lê as últimas mensagens quando rodar.
 *
 * Não usa `source_event_id`: o índice único `(organization_id, source_event_id)`
 * faria o segundo agente colidir com o primeiro no mesmo evento.
 *
 * Mensagem ENVIADA pela equipe (v2): o trigger `trg_messages_emit_event` é
 * AFTER INSERT e emite UM evento por linha conforme o status na inserção —
 * `message.sending` (envio pelo CRM), `message.outbound` (enfileirada) ou
 * `message.sent` (eco `fromMe` do celular, que já entra enviado). Assinamos os
 * três; `message.failed` fica de fora. A saída só acorda o agente que tem
 * `read_media` ligado E um tipo ativo com origem equipe|ambos E a mensagem traz
 * mídia desse tipo — texto da equipe nunca custa um turno.
 *
 * Fica de fora: conversa de grupo, e contato sem lead ativo num pipeline do agente. A configuração é relida no
 * turno (o agente pode ser desligado durante o debounce).
 *
 * ⚠️ Service role / pool: TODA consulta filtra `organization_id`, que vem da
 * linha do event_log — nunca do conteúdo do payload.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { SystemAgentTurnPayload } from "@/lib/agent-engine/queue/queue";
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import { normalizarMediaSettings, tipoDaMidia, tiposQueAcordamComEquipe } from "@/lib/agente-do-sistema/media-settings";

/**
 * Job pendente do mesmo agente+contato bloqueia enfileirar outro turno — exceto a
 * rodada retroativa ("Verificar negócios anteriores"): ela roda com permissões
 * reduzidas e sem a mídia da mensagem nova, então não pode engolir o turno ao vivo.
 */
export const SQL_JOB_PENDENTE = `select 1 from job_queue
  where organization_id = $1 and kind = 'system_agent_turn' and status = 'pending'
    and contact_id = $2 and payload->>'system_agent_id' = $3
    and coalesce(payload->>'modo', '') <> 'retroativo'
  limit 1`;

export const AGENTE_DO_SISTEMA_HANDLER_KEY = "agente-do-sistema.v1";
export const DEBOUNCE_MS = 60_000;

export interface JobDoAgente {
  agentId: string;
  contactId: string;
  payload: SystemAgentTurnPayload;
  runAfter: Date;
}

export interface MensagemDoEvento {
  direction: string;
  conversation_id: string | null;
  type?: string | null;
  media_mime?: string | null;
}

export interface AgenteLigado {
  id: string;
  pipeline_ids: string[] | null;
  read_media?: boolean | null;
  /** Ausente em banco sem a migration 9133 — vale o padrão (nenhum tipo). */
  media_settings?: unknown;
}

export interface AgenteDoSistemaPortas {
  mensagem(orgId: string, messageId: string): Promise<MensagemDoEvento | null>;
  conversa(orgId: string, conversationId: string): Promise<{ contact_id: string | null; is_group: boolean | null } | null>;
  agentesLigados(orgId: string): Promise<AgenteLigado[]>;
  pipelineDoLeadAtivo(orgId: string, contactId: string): Promise<string | null>;
  temJobPendente(orgId: string, agentId: string, contactId: string): Promise<boolean>;
  enfileira(orgId: string, job: JobDoAgente): Promise<void>;
}

export interface ResultadoDoEnfileiramento {
  enfileirados: number;
  motivo?: string;
}

export async function enfileirarTurnosDoAgenteDoSistema(
  row: EventRow,
  p: AgenteDoSistemaPortas,
  agora: Date = new Date(),
): Promise<ResultadoDoEnfileiramento> {
  const orgId = row.organization_id;
  const payloadMessageId = row.payload?.["message_id"] as string | undefined;
  const saida = row.event_type !== "message.received";
  // UM evento por mensagem de saída: só o do trigger `trg_messages_emit_event`
  // conta, e ele SEMPRE carrega `message_id` no payload. A rota de envio do CRM
  // (app/api/v1/messages/_handler.ts) emite um `message.sent` explícito a mais
  // para a mesma linha, com payload `{status, conversation_id}` — sem
  // `message_id` —, que chega depois do `message.sending` do trigger. Ele é
  // descartado aqui, antes de qualquer leitura.
  if (saida && !payloadMessageId) return { enfileirados: 0, motivo: "evento_duplicado_da_rota" };
  const messageId = payloadMessageId ?? row.entity_id ?? null;
  if (!messageId) return { enfileirados: 0, motivo: "sem_message_id" };

  // Saída: a mensagem é lida PRIMEIRO — texto da equipe custa uma consulta e
  // nenhuma busca de agente.
  let msg: MensagemDoEvento | null = null;
  if (saida) {
    msg = await p.mensagem(orgId, messageId);
    if (!msg) return { enfileirados: 0, motivo: "mensagem_nao_encontrada" };
    if (msg.direction === "outbound" && !tipoDaMidia(msg.type, msg.media_mime)) {
      return { enfileirados: 0, motivo: "saida_sem_midia" };
    }
  }

  let agentes = await p.agentesLigados(orgId);
  if (agentes.length === 0) return { enfileirados: 0, motivo: "sem_agente" };

  msg ??= await p.mensagem(orgId, messageId);
  if (!msg) return { enfileirados: 0, motivo: "mensagem_nao_encontrada" };
  if (msg.direction === "outbound") {
    const tipo = tipoDaMidia(msg.type, msg.media_mime);
    if (!tipo) return { enfileirados: 0, motivo: "saida_sem_midia" };
    agentes = agentes.filter(
      (a) => a.read_media === true && tiposQueAcordamComEquipe(normalizarMediaSettings(a.media_settings)).includes(tipo),
    );
    if (agentes.length === 0) return { enfileirados: 0, motivo: "nenhum_agente_le_midia_da_equipe" };
  } else if (msg.direction !== "inbound") {
    return { enfileirados: 0, motivo: "nao_inbound" };
  }
  if (!msg.conversation_id) return { enfileirados: 0, motivo: "sem_conversa" };

  const conversa = await p.conversa(orgId, msg.conversation_id);
  if (!conversa) return { enfileirados: 0, motivo: "sem_conversa" };
  if (conversa.is_group === true) return { enfileirados: 0, motivo: "grupo" };
  if (!conversa.contact_id) return { enfileirados: 0, motivo: "sem_contato" };
  const contactId = conversa.contact_id;

  const pipeline = await p.pipelineDoLeadAtivo(orgId, contactId);
  if (!pipeline) return { enfileirados: 0, motivo: "sem_lead" };

  let enfileirados = 0;
  for (const agente of agentes) {
    if (!(agente.pipeline_ids ?? []).includes(pipeline)) continue;
    if (await p.temJobPendente(orgId, agente.id, contactId)) continue;
    await p.enfileira(orgId, {
      agentId: agente.id,
      contactId,
      payload: { system_agent_id: agente.id, conversation_id: msg.conversation_id, message_id: messageId },
      runAfter: new Date(agora.getTime() + DEBOUNCE_MS),
    });
    enfileirados++;
  }
  return enfileirados > 0 ? { enfileirados } : { enfileirados, motivo: "fora_do_escopo_ou_pendente" };
}

/** Erro de leitura LANÇA: devolver `skipped` perderia o turno; lançando, o dispatcher re-tenta. */
function falhou(onde: string, error: { message?: string } | null): void {
  if (error) throw new Error(`agente-do-sistema: leitura de ${onde} falhou: ${error.message ?? "erro"}`);
}

export async function criarPortasDoAgenteDoSistema(admin: SupabaseClient): Promise<AgenteDoSistemaPortas> {
  const [{ getRequestPool }, { enqueueJob }] = await Promise.all([
    import("@/lib/agent-engine/db/request-pool"),
    import("@/lib/agent-engine/queue/queue"),
  ]);
  return {
    async mensagem(orgId, messageId) {
      const { data, error } = await admin
        .from("messages")
        .select("direction, conversation_id, type, media_mime")
        .eq("organization_id", orgId)
        .eq("id", messageId)
        .maybeSingle();
      falhou("messages", error);
      return (data as MensagemDoEvento | null) ?? null;
    },
    async conversa(orgId, conversationId) {
      const { data, error } = await admin
        .from("conversations")
        .select("contact_id, is_group")
        .eq("organization_id", orgId)
        .eq("id", conversationId)
        .maybeSingle();
      falhou("conversations", error);
      return (data as { contact_id: string | null; is_group: boolean | null } | null) ?? null;
    },
    async agentesLigados(orgId) {
      // Só o kind `padrao` acorda por mensagem: o de atendimento só avalia (cron),
      // e não pode mover etapa com permissões guardadas. Banco sem a 9135 (`kind`)
      // ou sem a 9133 (`media_settings`): repete sem a coluna ausente — a 9133
      // precede a 9135, então a ordem das tentativas é kind, depois media_settings.
      const ler = (colunas: string, comKind: boolean) => {
        const q = admin.from("system_agents").select(colunas).eq("organization_id", orgId).eq("enabled", true);
        return comKind ? q.eq("kind", "padrao") : q;
      };
      const faltaColuna = (e: { code?: string; message?: string } | null) =>
        !!e && (e.code === "42703" || e.code === "PGRST204" || /kind/i.test(e.message ?? ""));
      let r = await ler("id, pipeline_ids, read_media, media_settings", true);
      if (faltaColuna(r.error as { code?: string; message?: string } | null))
        r = await ler("id, pipeline_ids, read_media, media_settings", false);
      if (faltaColuna(r.error as { code?: string; message?: string } | null))
        r = await ler("id, pipeline_ids, read_media", false);
      falhou("system_agents", r.error);
      return (r.data ?? []) as unknown as AgenteLigado[];
    },
    async pipelineDoLeadAtivo(orgId, contactId) {
      const { data: leads, error: erroLeads } = await admin
        .from("crm_leads")
        .select("id, organization_id, pipeline_id, status, last_activity_at, created_at")
        .eq("organization_id", orgId)
        .eq("contact_id", contactId);
      falhou("crm_leads", erroLeads);
      const { data: padrao, error: erroPadrao } = await admin
        .from("crm_pipelines")
        .select("id")
        .eq("organization_id", orgId)
        .eq("is_default", true)
        .eq("is_archived", false)
        .limit(1)
        .maybeSingle();
      falhou("crm_pipelines", erroPadrao);
      const lista = (leads ?? []) as LeadCandidate[];
      const alvo = resolveActiveLeadForContact(lista, {
        defaultPipelineId: (padrao as { id: string } | null)?.id ?? null,
      });
      if (!alvo.routed) return null;
      return lista.find((l) => l.id === alvo.leadId)?.pipeline_id ?? null;
    },
    async temJobPendente(orgId, agentId, contactId) {
      // Só `pending` bloqueia: um job `running` já leu o contexto, então a mensagem nova pede turno novo.
      const { rows } = await getRequestPool().query(SQL_JOB_PENDENTE, [orgId, contactId, agentId]);
      return rows.length > 0;
    },
    async enfileira(orgId, job) {
      await enqueueJob(getRequestPool(), orgId, {
        kind: "system_agent_turn",
        leadId: job.contactId,
        payload: { ...job.payload },
        runAfter: job.runAfter,
      });
    },
  };
}

export const agenteDoSistemaHandler: EventHandler = {
  key: AGENTE_DO_SISTEMA_HANDLER_KEY,
  naOrgParada: "pula",
  events: ["message.received", "message.sending", "message.sent", "message.outbound"],
  async handle(row): Promise<HandlerResult> {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const portas = await criarPortasDoAgenteDoSistema(createAdminClient());
    const r = await enfileirarTurnosDoAgenteDoSistema(row, portas);
    return r.enfileirados > 0
      ? { consumer_key: AGENTE_DO_SISTEMA_HANDLER_KEY, status: "ok", detail: String(r.enfileirados) }
      : { consumer_key: AGENTE_DO_SISTEMA_HANDLER_KEY, status: "skipped", detail: r.motivo };
  },
};
