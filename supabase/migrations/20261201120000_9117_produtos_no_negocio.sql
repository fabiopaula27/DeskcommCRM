-- ============================================================================
-- 9117 — PRODUTOS NO NEGÓCIO
--
-- (A) O produto do catálogo diz como é precificado: `fixo` (o preço de venda
--     vai direto ao negócio) ou `orcamento` (entra sem preço; o vendedor
--     preenche à mão depois de enviar o orçamento).
-- (B) `crm_lead_products`: os itens de cada negócio. Guarda o NOME do produto no
--     momento em que entrou — renomear ou apagar o produto não apaga o
--     histórico do negócio. `preco_unit_cents` nulo = "a definir".
-- Leitura: a organização. Escrita: agent+ (mesmo desenho de crm_tasks, 0210).
-- ============================================================================

alter table public.catalog_products
  add column if not exists tipo_de_preco text not null default 'fixo';

alter table public.catalog_products
  drop constraint if exists catalog_products_tipo_de_preco_check;
alter table public.catalog_products
  add constraint catalog_products_tipo_de_preco_check check (tipo_de_preco in ('fixo', 'orcamento'));

create table if not exists public.crm_lead_products (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  lead_id uuid not null references public.crm_leads(id) on delete cascade,
  product_id uuid references public.catalog_products(id) on delete set null,
  nome text not null,
  tipo_de_preco text not null default 'fixo',
  quantidade numeric(12,3) not null default 1,
  preco_unit_cents bigint,
  desconto_cents bigint not null default 0,
  vendido boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_lead_products_nome_check check (length(btrim(nome)) > 0),
  constraint crm_lead_products_tipo_check check (tipo_de_preco in ('fixo', 'orcamento')),
  constraint crm_lead_products_quantidade_check check (quantidade > 0),
  constraint crm_lead_products_preco_check check (preco_unit_cents is null or preco_unit_cents >= 0),
  constraint crm_lead_products_desconto_check check (desconto_cents >= 0)
);

create index if not exists idx_crm_lead_products_lead on public.crm_lead_products (lead_id, created_at);
create index if not exists idx_crm_lead_products_org on public.crm_lead_products (organization_id);

alter table public.crm_lead_products enable row level security;

drop policy if exists crm_lead_products_select on public.crm_lead_products;
create policy crm_lead_products_select on public.crm_lead_products
  for select using (
    (organization_id in (select public.fn_user_org_ids())) or public.fn_is_platform_admin()
  );

drop policy if exists crm_lead_products_write on public.crm_lead_products;
create policy crm_lead_products_write on public.crm_lead_products
  using (
    public.fn_is_platform_admin()
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'agent'))
  )
  with check (
    public.fn_is_platform_admin()
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'agent')
        and exists (select 1 from public.crm_leads l where l.id = lead_id and l.organization_id = crm_lead_products.organization_id))
  );

revoke all on public.crm_lead_products from anon;
grant select, insert, update, delete on public.crm_lead_products to authenticated;
grant all on public.crm_lead_products to service_role;

drop trigger if exists trg_crm_lead_products_updated_at on public.crm_lead_products;
create trigger trg_crm_lead_products_updated_at
  before update on public.crm_lead_products
  for each row execute function public.fn_set_updated_at();

notify pgrst, 'reload schema';
