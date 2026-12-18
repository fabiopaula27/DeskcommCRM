-- manifest: colunas do Embedded Signup da Meta (app_id/config_id da instalação; PIN e desfecho do /register por sessão)
--
-- 9130 — Embedded Signup com coexistência. Idempotente; sem BEGIN/COMMIT.
-- Espelho no apêndice do baseline.sql, bloco "-- ---- meta embedded signup (migration 9130) ----".

alter table public.platform_meta_app
  add column if not exists app_id text,
  add column if not exists embedded_signup_config_id text;

alter table public.channel_sessions
  add column if not exists meta_register_pin_encrypted text,
  add column if not exists meta_register_erro text,
  add column if not exists meta_register_em timestamptz,
  add column if not exists meta_onboarding_modo text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.channel_sessions'::regclass
      and conname = 'channel_sessions_meta_onboarding_modo_check'
  ) then
    alter table public.channel_sessions
      add constraint channel_sessions_meta_onboarding_modo_check
      check (meta_onboarding_modo is null or meta_onboarding_modo in ('novo', 'coexistencia'));
  end if;
end $$;

comment on column public.platform_meta_app.app_id is
  'App ID da Meta desta instalação (público: vai ao browser para o FB.init). Piso: META_APP_ID do .env.';
comment on column public.platform_meta_app.embedded_signup_config_id is
  'config_id do Embedded Signup (Facebook Login for Business). Piso: META_EMBEDDED_SIGNUP_CONFIG_ID do .env.';
comment on column public.channel_sessions.meta_register_pin_encrypted is
  'PIN de 6 dígitos do /register, cifrado (encryptWebhookSecret). Nunca em claro.';
comment on column public.channel_sessions.meta_register_erro is
  'Motivo legível da última falha do /register; null quando registrou ou não se aplica.';
comment on column public.channel_sessions.meta_register_em is
  'Quando o /register da Cloud API foi concluído com sucesso.';
comment on column public.channel_sessions.meta_onboarding_modo is
  'Como o número entrou pelo Embedded Signup: novo | coexistencia.';
