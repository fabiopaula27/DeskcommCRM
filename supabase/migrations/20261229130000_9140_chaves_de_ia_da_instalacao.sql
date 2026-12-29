-- manifest: chaves de IA da instalação pela tela — tabela platform_ai_keys (uma chave cifrada por provedor, service_role-only), que vence ANTHROPIC/OPENAI/OPENROUTER_API_KEY do .env
--
-- Spec: docs/superpowers/specs/2026-12-29-chaves-de-ia-na-tela-design.md.
-- Espelho idêntico no apêndice do baseline.sql (antes da VARREDURA anon).

-- ---- chaves de IA da instalação pela tela (migration 9140) ----
-- Uma linha por provedor com chave de plataforma (anthropic, openai, openrouter).
-- Escopo de INSTALAÇÃO, como platform_smtp_settings: RLS ligada sem policy e
-- grants revogados de anon/authenticated — o PostgREST não a serve. A chave é
-- cifrada por fn_encrypt_oauth e nunca volta ao browser; a tela só recebe os
-- 4 últimos caracteres (`ultimos4`). Precedência no runtime: esta tabela > .env.
-- Idempotente: tabela, comentários e trigger com if not exists/drop if exists.
create table if not exists public.platform_ai_keys (
  provider text primary key,
  api_key_encrypted bytea not null,
  ultimos4 text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint platform_ai_keys_provider check (provider in ('anthropic', 'openai', 'openrouter')),
  constraint platform_ai_keys_ultimos4 check (char_length(ultimos4) <= 4)
);

comment on table public.platform_ai_keys is
  'Chaves de IA DESTA INSTALAÇÃO cadastradas pela tela (admin › Cobrança › IA). Server-side only: RLS sem policies e grants revogados de anon/authenticated. Vence a variável de ambiente do mesmo provedor (lib/instalacao/chaves-de-ia.ts).';
comment on column public.platform_ai_keys.api_key_encrypted is
  'Cifrada por fn_encrypt_oauth. Nunca gravar em claro; nunca devolver ao browser.';

alter table public.platform_ai_keys enable row level security;
revoke all on public.platform_ai_keys from anon, authenticated;
grant select, insert, update, delete on public.platform_ai_keys to service_role;

drop trigger if exists trg_platform_ai_keys_updated_at on public.platform_ai_keys;
create trigger trg_platform_ai_keys_updated_at
  before update on public.platform_ai_keys
  for each row execute function public.fn_set_updated_at();

notify pgrst, 'reload schema';
-- ---- fim chaves de IA da instalação pela tela (migration 9140) ----
