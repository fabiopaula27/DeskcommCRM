-- manifest: **Token da Meta recusado (Graph code 190) vira aviso na Central.** `agent_inbox_items_kind_check` ganha `meta_token_invalid` (lista completa, última migration que reconstrói a constraint) e um índice único parcial garante UM aviso aberto por sessão de canal; o emissor é `lib/channels/meta/token-invalido.ts`, chamado pelo `send` do adapter `meta-cloud` e que nunca bloqueia nem lança.

-- 9131 — `agent_inbox_items.kind` ganha 'meta_token_invalid'.
-- Idempotente; sem BEGIN/COMMIT. A lista só CRESCE (nenhuma linha viola a nova).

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
    'other'
  ));

-- Um canal com token inválido = um aviso ABERTO (dedupe antes do índice, para o
-- update.sh de qualquer clone nunca quebrar ao criá-lo). Mesmo padrão da 0589.
with repetidas as (
  select id,
         row_number() over (
           partition by organization_id, kind, ref_id
           order by created_at asc, id asc
         ) as ordem
    from public.agent_inbox_items
   where status = 'open'
     and kind = 'meta_token_invalid'
)
update public.agent_inbox_items i
   set status = 'resolved',
       resolved_at = now()
  from repetidas r
 where i.id = r.id
   and r.ordem > 1;

create unique index if not exists agent_inbox_meta_token_invalid_aberto_unico
  on public.agent_inbox_items (organization_id, kind, ref_id)
  where status = 'open' and kind = 'meta_token_invalid';
