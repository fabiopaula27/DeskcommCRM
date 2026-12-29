-- manifest: IA padrão da organização — ai_agent_versions.usa_ia_padrao e system_agents.usa_ia_padrao (flag "Padrão da organização"); provedor/modelo padrão moram em platform_config (IA_PADRAO_PROVEDOR, IA_PADRAO_MODELO), sem tabela nova
--
-- Spec: docs/superpowers/specs/2026-12-29-ia-padrao-da-organizacao-design.md.
-- Espelho idempotente no apêndice do baseline.sql, bloco
-- "-- ---- IA padrão da organização (migration 9139) ----" (antes da VARREDURA anon).
--
-- A configuração é da INSTALAÇÃO e reusa public.platform_config (service_role-only,
-- uma linha por chave): nenhuma tabela nem função nova. Sem backfill: todo agente
-- existente fica false e segue com o provedor/credencial que já tinha.

alter table public.ai_agent_versions add column if not exists usa_ia_padrao boolean not null default false;
comment on column public.ai_agent_versions.usa_ia_padrao is
  'Versão no "Padrão da organização": provedor e modelo saem da IA padrão da INSTALAÇÃO (platform_config IA_PADRAO_PROVEDOR/IA_PADRAO_MODELO), resolvida a cada turno, com a chave da instalação (conta tokens do plano). provider/model da linha são só o retrato da hora em que foi salva (migration 9139).';

alter table public.system_agents add column if not exists usa_ia_padrao boolean not null default false;
comment on column public.system_agents.usa_ia_padrao is
  'Agente do sistema no "Padrão da organização": provedor e modelo saem da IA padrão da instalação, com a chave da instalação (migration 9139).';

notify pgrst, 'reload schema';
