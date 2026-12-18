-- manifest: tabelas de novidades da plataforma e leitura por usuário
-- Novidades da plataforma (publicadas pelo admin) e leitura por usuário.
-- Tabelas de plataforma: sem organization_id; RLS ligada sem policy, só service role acessa.
create table if not exists public.platform_news (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('funcao','correcao')),
  titulo text not null,
  resumo text not null,
  itens jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists platform_news_created_at_id_idx
  on public.platform_news (created_at desc, id desc);

create table if not exists public.platform_news_reads (
  news_id uuid not null references public.platform_news(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (news_id, user_id)
);

alter table public.platform_news enable row level security;
alter table public.platform_news_reads enable row level security;

revoke all on table public.platform_news from anon, authenticated;
revoke all on table public.platform_news_reads from anon, authenticated;
