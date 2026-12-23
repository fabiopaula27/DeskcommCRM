-- manifest: agente de atendimento — system_agents.kind/evaluation_settings, outcome 'avaliou' e tabela service_evaluations (nota por critério, evidências e falhas)
--
-- Spec: docs/superpowers/specs/2026-12-22-agente-de-atendimento-design.md
-- Espelho idempotente no apêndice do baseline.sql, bloco
-- "-- ---- agente de atendimento (migration 9135) ----".

alter table public.system_agents
  add column if not exists kind text not null default 'padrao';
alter table public.system_agents
  add column if not exists evaluation_settings jsonb not null default '{}'::jsonb;

-- Constraints: derrubar antes de criar (re-aplicável). Nenhuma linha existente
-- as viola: as colunas nascem com o default, que as satisfaz.
alter table public.system_agents drop constraint if exists system_agents_kind_check;
alter table public.system_agents add constraint system_agents_kind_check
  check (kind in ('padrao','atendimento'));
alter table public.system_agents drop constraint if exists system_agents_evaluation_settings_objeto;
alter table public.system_agents add constraint system_agents_evaluation_settings_objeto
  check (jsonb_typeof(evaluation_settings) = 'object');

-- O histórico do agente aceita o desfecho 'avaliou' (avaliação concluída).
-- Ao recriar esta constraint numa migration futura, mantenha 'avaliou'.
alter table public.system_agent_runs drop constraint if exists system_agent_runs_outcome_check;
alter table public.system_agent_runs add constraint system_agent_runs_outcome_check
  check (outcome in ('agiu','nada_a_fazer','pulado:desligado','pulado:sem_lead','pulado:limite_diario','pulado:orcamento','pulado:mudanca_humana_recente','erro','avaliou'));

create table if not exists public.service_evaluations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  system_agent_id uuid references public.system_agents(id) on delete set null,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  lead_id uuid references public.crm_leads(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  tipo_atendimento text,
  perfis jsonb not null default '[]'::jsonb,
  nota_geral numeric(5,2),
  classificacao text,
  notas jsonb not null default '{}'::jsonb,
  pontos_positivos jsonb not null default '[]'::jsonb,
  pontos_negativos jsonb not null default '[]'::jsonb,
  evidencias jsonb not null default '[]'::jsonb,
  falhas jsonb not null default '[]'::jsonb,
  recomendacoes jsonb not null default '[]'::jsonb,
  tempos jsonb not null default '{}'::jsonb,
  confianca numeric(3,2),
  status text not null default 'concluida',
  ultima_mensagem_em timestamptz,
  modelo text,
  created_at timestamptz not null default now(),
  constraint service_evaluations_classificacao_check
    check (classificacao is null or classificacao in ('excelente','muito_bom','bom','precisa_melhorar','critico')),
  constraint service_evaluations_status_check
    check (status in ('concluida','pendente','revisada')),
  constraint service_evaluations_perfis_lista check (jsonb_typeof(perfis) = 'array'),
  constraint service_evaluations_pontos_positivos_lista check (jsonb_typeof(pontos_positivos) = 'array'),
  constraint service_evaluations_pontos_negativos_lista check (jsonb_typeof(pontos_negativos) = 'array'),
  constraint service_evaluations_evidencias_lista check (jsonb_typeof(evidencias) = 'array'),
  constraint service_evaluations_falhas_lista check (jsonb_typeof(falhas) = 'array'),
  constraint service_evaluations_recomendacoes_lista check (jsonb_typeof(recomendacoes) = 'array')
);

create index if not exists idx_service_evaluations_conversa
  on public.service_evaluations (organization_id, conversation_id, created_at desc);
create index if not exists idx_service_evaluations_usuario
  on public.service_evaluations (organization_id, user_id, created_at desc);
create index if not exists idx_service_evaluations_agente
  on public.service_evaluations (organization_id, system_agent_id, created_at desc);

alter table public.service_evaluations enable row level security;

drop policy if exists tenant_isolation_service_evaluations_all on public.service_evaluations;
create policy tenant_isolation_service_evaluations_all on public.service_evaluations
  for all using (organization_id in (select public.fn_user_org_ids()))
  with check (organization_id in (select public.fn_user_org_ids()));

-- Sem UPDATE/DELETE pela API: a escrita é do worker (service_role).
revoke insert, update, delete, truncate on public.service_evaluations from anon, authenticated;
revoke select on public.service_evaluations from anon;
grant select on public.service_evaluations to authenticated;
grant select, insert, update, delete on public.service_evaluations to service_role;
