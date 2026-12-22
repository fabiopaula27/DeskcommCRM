-- manifest: agente do sistema v2 — media_settings em system_agents (leitura guiada de foto/documento: de quem ler, instrução e exemplo por tipo)
--
-- Spec: docs/superpowers/specs/2026-12-22-agente-do-sistema-v2-design.md
-- Espelho idempotente no apêndice do baseline.sql, bloco
-- "-- ---- agente do sistema v2 (migration 9133) ----".

alter table public.system_agents
  add column if not exists media_settings jsonb not null default '{}'::jsonb;

-- Constraint: derrubar antes de criar (re-aplicável). Nenhuma linha existente
-- a viola: a coluna nasce com o default, que a satisfaz.
alter table public.system_agents drop constraint if exists system_agents_media_settings_objeto;
alter table public.system_agents add constraint system_agents_media_settings_objeto
  check (jsonb_typeof(media_settings) = 'object');
