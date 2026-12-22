-- manifest: agente do sistema v2 — media_settings (leitura guiada de foto/documento), evaluate_after_minutes (avaliação de atendimento) e desfecho 'avaliacao' em system_agent_runs
--
-- Spec: docs/superpowers/specs/2026-12-22-agente-do-sistema-v2-design.md
-- Espelho idempotente no apêndice do baseline.sql, bloco
-- "-- ---- agente do sistema v2 (migration 9133) ----".
-- permissions.avaliar (jsonb) não precisa de coluna nem backfill: a ausência da
-- chave lê como false (config.ts / normalizarPermissoes).

alter table public.system_agents
  add column if not exists media_settings jsonb not null default '{}'::jsonb;
alter table public.system_agents
  add column if not exists evaluate_after_minutes int not null default 120;

-- Constraints: derrubar antes de criar (re-aplicável). Nenhuma linha existente
-- as viola: as colunas nascem com o default, que as satisfaz.
alter table public.system_agents drop constraint if exists system_agents_media_settings_objeto;
alter table public.system_agents add constraint system_agents_media_settings_objeto
  check (jsonb_typeof(media_settings) = 'object');
alter table public.system_agents drop constraint if exists system_agents_evaluate_after_minutes_faixa;
alter table public.system_agents add constraint system_agents_evaluate_after_minutes_faixa
  check (evaluate_after_minutes between 30 and 10080);

-- Vocabulário de desfecho ampliado com 'avaliacao' (a avaliação de atendimento).
-- A lista é a COMPLETA: a da 9127 mais o valor novo. Coluna de vocabulário
-- fechado com CHECK desde a 9127, então a lista entra aqui, não só no TypeScript.
alter table public.system_agent_runs drop constraint if exists system_agent_runs_outcome_check;
alter table public.system_agent_runs add constraint system_agent_runs_outcome_check
  check (outcome in ('agiu','nada_a_fazer','pulado:desligado','pulado:sem_lead','pulado:limite_diario','pulado:orcamento','pulado:mudanca_humana_recente','erro','avaliacao'));
