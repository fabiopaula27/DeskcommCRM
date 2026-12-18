-- manifest: report_schedules.abas (text[]) guarda as abas do relatório que entram no PDF agendado; null quer dizer todas (inclusive seções futuras), e o CHECK report_schedules_abas_validas recusa lista vazia e chave desconhecida
--
-- 9128 — PDF do Relatório por abas.
-- Spec: docs/superpowers/specs/2026-12-18-pdf-por-abas-design.md
-- Espelho idempotente no apêndice do baseline.sql, bloco
-- "-- ---- report_schedules.abas (migration 9128) ----".
-- Agendamentos existentes ficam com null (todas): nenhum dado a corrigir antes do CHECK.

alter table public.report_schedules
  add column if not exists abas text[];

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'report_schedules_abas_validas') then
    alter table public.report_schedules
      add constraint report_schedules_abas_validas
      check (abas is null or (cardinality(abas) > 0 and abas <@ array['atendimento','templates','leads','metas','funil','rastreador','ia']::text[]));
  end if;
end
$$;
