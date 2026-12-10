-- manifest: **Prospecção CNPJ Receita — configuração da integração.** Tabela `prospecting_receita_settings` (URL base + chave de API cifrada por organização), RLS de tenant; a chave cifrada só é legível pelo service_role.

create table if not exists public.prospecting_receita_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  base_url text not null,
  api_key_ciphertext bytea not null,
  api_key_iv bytea not null,
  api_key_tag bytea not null,
  api_key_last4 text not null,
  last_check_at timestamptz,
  last_check_error text,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

comment on table public.prospecting_receita_settings is
  'Integração Sistema Receita (prospecção por CNPJ) de UMA organização: URL base e chave de API cifrada (AES-256-GCM, mesma forma de EncryptedSecret). A escrita e a leitura da chave são server-side (service_role); authenticated só lê colunas não secretas.';

alter table public.prospecting_receita_settings enable row level security;
drop policy if exists tenant_isolation_prospecting_receita_settings_all on public.prospecting_receita_settings;
create policy tenant_isolation_prospecting_receita_settings_all on public.prospecting_receita_settings
  for all using (organization_id in (select public.fn_user_org_ids()))
  with check (organization_id in (select public.fn_user_org_ids()));

revoke all on public.prospecting_receita_settings from public, anon, authenticated;
grant all on public.prospecting_receita_settings to service_role;
grant select (organization_id, base_url, api_key_last4, last_check_at, last_check_error, updated_by, updated_at)
  on public.prospecting_receita_settings to authenticated;

notify pgrst, 'reload schema';
