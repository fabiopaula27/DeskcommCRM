-- manifest: tira message.sending/sent/outbound da lista de registro — a saída da equipe com mídia passa a acordar o agente do sistema (v2)
--
-- ---- saída da equipe acorda o agente do sistema (migration 9134) ----
--
-- O agente do sistema v2 lê foto/documento ENVIADOS PELA EQUIPE (origem
-- "equipe"/"ambos"). O trigger `trg_messages_emit_event` (AFTER INSERT) emite um
-- evento por mensagem de saída conforme o status na inserção:
-- `message.sending` (envio pelo CRM), `message.outbound` (enfileirada) ou
-- `message.sent` (eco fromMe do celular). Os três estavam na lista de REGISTRO
-- da 0239, que faz a linha nascer `done` — e o drain nunca os entregaria ao
-- `agente-do-sistema.v1`. Mesma armadilha que a 0417 desarmou para
-- `message.failed`, e mesmo conserto: a lista sem esses tipos.
--
-- Custo: toda mensagem de saída passa a ser uma linha `pending` drenada; o
-- handler descarta em uma consulta quando não há agente que leia mídia da
-- equipe (texto nem chega a consultar agente por tipo).
--
-- Idempotente (create or replace). Não há backfill: as linhas antigas desses
-- tipos já estão `done`, e reabri-las acordaria o agente para o passado.
create or replace function public.fn_event_log_e_registro(p_event_type text)
returns boolean
language sql
immutable
set search_path to 'public', 'pg_temp'
as $$
  select p_event_type = any (array[
    -- IA e agente
    'ai.responded',
    'ai_agent.created',
    'ai_agent.published',
    'ai_agent.run_completed',
    'ai_agent.run_failed',
    'ai_agent.run_started',
    -- agente (harness) — o motor registra quando não há negócio para pendurar
    'agent.activity_unrouted',
    -- canal e conversa
    'channel_session.status_changed',
    'conversation.claimed',
    'conversation.transferred',
    'whatsapp.chat_id_not_recognized',
    'whatsapp.conversation_mark_failed',
    -- contato, lead, organização e plataforma ('lead.reopened' saiu na 0534)
    'contact.anonymized',
    'contact.created',
    'contact.deleted',
    'contact.updated',
    'crm.activity_write_failed',
    'incident.resolved',
    'lead.bulk_assigned',
    'lead.bulk_deleted',
    'lead.bulk_tagged',
    'lead.risk_backlog_seeded',
    'lead.updated',
    'org.updated',
    'tenant.onboarded',
    'tenant.reactivated',
    'tenant.suspended',
    'user.profile_updated',
    -- mensagem: 'message.failed' saiu na 0417; 'message.outbound',
    -- 'message.sending' e 'message.sent' saíram na 9134 (agente do sistema v2)
    -- LGPD
    'lgpd.export_delivered',
    'lgpd.export_generated',
    'lgpd.redact_applied',
    'lgpd.redact_failed'
  ]::text[]);
$$;

-- Mesma ACL da 0239/0417 (create or replace preserva os grants; repetir não custa
-- nada e deixa o arquivo autocontido para quem lê só esta migration).
revoke all on function public.fn_event_log_e_registro(text) from public, anon;
grant execute on function public.fn_event_log_e_registro(text) to authenticated, service_role;

-- Backfill? NENHUM, e de propósito: as linhas antigas de `message.failed` já
-- nasceram `done` como registro e continuam legíveis como estão. Voltar uma
-- delas para `pending` faria o motor reprocessar evento velho — regra rodando
-- hoje por falha de entrega de semanas atrás, com o estado do contato de hoje.
