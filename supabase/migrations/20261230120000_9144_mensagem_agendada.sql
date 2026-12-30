-- manifest: **Mensagem agendada na conversa do Inbox.** Tabela `scheduled_messages` (texto, anexo opcional já no Storage, `send_at`, status agendada/enviando/enviada/falhou/cancelada) com RLS por organização e índice parcial da varredura; o cron `scheduled-messages` reivindica por CAS de status e envia pela mesma porta do Inbox. `agent_inbox_items.kind` ganha `scheduled_message_failed` (lista completa) para o aviso de falha na Central.

-- 9144 — idempotente, sem BEGIN/COMMIT, sem função nova.

create table if not exists public.scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  body text not null,
  attachment_path text,
  attachment_mime text,
  attachment_name text,
  attachment_size_bytes bigint,
  send_at timestamptz not null,
  status text not null default 'scheduled',
  error text,
  sent_message_id uuid references public.messages(id) on delete set null,
  attempted_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint scheduled_messages_status_check
    check (status in ('scheduled','sending','sent','failed','cancelled')),
  constraint scheduled_messages_body_tamanho check (char_length(body) between 1 and 1000),
  constraint scheduled_messages_anexo_completo
    check ((attachment_path is null) = (attachment_mime is null))
);

create index if not exists idx_scheduled_messages_vencidas
  on public.scheduled_messages (send_at)
  where status = 'scheduled';
create index if not exists idx_scheduled_messages_conversa
  on public.scheduled_messages (organization_id, conversation_id, send_at desc);

alter table public.scheduled_messages enable row level security;

drop policy if exists tenant_isolation_scheduled_messages_all on public.scheduled_messages;
create policy tenant_isolation_scheduled_messages_all on public.scheduled_messages
  for all using (organization_id in (select public.fn_user_org_ids()))
  with check (organization_id in (select public.fn_user_org_ids()));

revoke all on public.scheduled_messages from anon;
grant select, insert, update on public.scheduled_messages to authenticated;
revoke delete, truncate on public.scheduled_messages from authenticated;
grant select, insert, update, delete on public.scheduled_messages to service_role;

alter table public.agent_inbox_items
  drop constraint if exists agent_inbox_items_kind_check;

alter table public.agent_inbox_items
  add constraint agent_inbox_items_kind_check check (kind in (
    'appointment_outcome_required',
    'appointment_recovery_review',
    'qr_rescan',
    'routing_unassigned',
    'job_dead',
    'event_dead',
    'budget_exceeded',
    'handoff',
    'promotion_review',
    'judge_unaligned',
    'followup_dead',
    'snooze_expired',
    'next_action_ambiguous',
    'risk_backlog_seeded',
    'reactivation_expired',
    'capabilities_missing',
    'message_send_stuck',
    'midia_nao_lida',
    'channel_template_review',
    'channel_number_alert',
    'promise_unfulfilled',
    'contact_proposal_expired',
    'budget_warning',
    'conhecimento_nao_indexado',
    'voice_call_missed',
    'case_stale',
    'aviso_de_caso_nao_entregue',
    'followup_sem_agente',
    'canal_mudo_sem_numero',
    'proposal_expired_notice',
    'proposal_acceptance_rate_drop',
    'proposal_promised_not_created',
    'proposta_travada',
    'proposta_pronta_para_revisao',
    'org_reativada',
    'jev_pedido_de_humano',
    'jev_parar_de_receber',
    'canal_pausado',
    'cobranca',
    'email_de_login_trocado',
    'task_due',
    'task_overdue',
    'recuperacao_da_queda',
    'cliente_sem_resposta_na_queda',
    'assinatura_desconectada',
    'meta_token_invalid',
    'scheduled_message_failed',
    'other'
  ));

notify pgrst, 'reload schema';
