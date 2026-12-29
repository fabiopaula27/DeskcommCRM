-- manifest: menu Serviços — catálogo, contratações e pagamentos avulsos do revendedor; assentos somam usuario_adicional ativo em fn_limite_do_plano
--
-- Spec: docs/superpowers/specs/2026-12-29-menu-servicos-design.md.
-- Espelho idêntico no apêndice do baseline.sql (antes da VARREDURA anon).

-- ---- menu de serviços (migration 9141) ----
-- ANTES da varredura de anon: cria função.
-- Catálogo do revendedor (escopo de INSTALAÇÃO, com visibilidade opcional por
-- organização), contratações e pagamentos avulsos por organização. Escrita só
-- service_role; leitura pela sessão filtrada por RLS. O efeito do pagamento é
-- aplicado uma vez, guardado por `efeito_aplicado_em` (lib/cobranca/servicos/).
create table if not exists public.cobranca_servicos (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(nome) between 1 and 120),
  descricao text check (descricao is null or char_length(descricao) <= 2000),
  preco_cents integer not null check (preco_cents > 0),
  currency text not null default 'BRL' check (currency = 'BRL'),
  cobranca text not null check (cobranca in ('unica', 'mensal')),
  parcelas_max smallint not null default 1 check (parcelas_max between 1 and 12),
  efeito text not null check (efeito in ('tokens', 'usuario_adicional', 'outro')),
  tokens_quantidade bigint,
  organizacao_alvo uuid references public.organizations(id) on delete cascade,
  arquivado_em timestamptz,
  criado_por uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.cobranca_servicos drop constraint if exists cobranca_servicos_tokens_coerente;
alter table public.cobranca_servicos add constraint cobranca_servicos_tokens_coerente
  check ((efeito = 'tokens') = (tokens_quantidade is not null and tokens_quantidade > 0));
alter table public.cobranca_servicos drop constraint if exists cobranca_servicos_parcelas_so_unica;
alter table public.cobranca_servicos add constraint cobranca_servicos_parcelas_so_unica
  check (cobranca = 'unica' or parcelas_max = 1);
comment on table public.cobranca_servicos is
  'Catálogo de serviços do revendedor (migration 9141). organizacao_alvo null = todas as empresas. Arquivar é lógico e não cancela contratações. Escrita só service_role.';

alter table public.cobranca_servicos enable row level security;
drop policy if exists cobranca_servicos_select_visiveis on public.cobranca_servicos;
create policy cobranca_servicos_select_visiveis on public.cobranca_servicos
  for select to authenticated
  using (arquivado_em is null
         and (organizacao_alvo is null or organizacao_alvo in (select public.fn_user_org_ids())));
revoke all on public.cobranca_servicos from anon, authenticated;
grant select on public.cobranca_servicos to authenticated;
grant select, insert, update, delete on public.cobranca_servicos to service_role;

drop trigger if exists trg_cobranca_servicos_touch on public.cobranca_servicos;
create trigger trg_cobranca_servicos_touch
  before update on public.cobranca_servicos
  for each row execute function public.fn_touch_updated_at();

create table if not exists public.cobranca_servicos_contratacoes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  servico_id uuid not null references public.cobranca_servicos(id) on delete restrict,
  situacao text not null default 'aguardando_pagamento'
    check (situacao in ('aguardando_pagamento', 'ativa', 'suspensa', 'cancelada', 'concluida')),
  cobranca text not null check (cobranca in ('unica', 'mensal')),
  efeito text not null check (efeito in ('tokens', 'usuario_adicional', 'outro')),
  nome_snapshot text not null,
  preco_cents_snapshot integer not null check (preco_cents_snapshot > 0),
  tokens_snapshot bigint,
  parcelas smallint not null default 1 check (parcelas between 1 and 12),
  proximo_vencimento date,
  cancelar_no_fim boolean not null default false,
  entregue_em timestamptz,
  criado_por uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_cobranca_servicos_contratacoes_org_situacao
  on public.cobranca_servicos_contratacoes (organization_id, situacao);
create index if not exists idx_cobranca_servicos_contratacoes_servico
  on public.cobranca_servicos_contratacoes (servico_id);
-- Uma mensalidade viva por serviço e empresa: duas abas não contratam duas vezes.
create unique index if not exists cobranca_servicos_contratacoes_mensal_viva
  on public.cobranca_servicos_contratacoes (organization_id, servico_id)
  where cobranca = 'mensal' and situacao in ('aguardando_pagamento', 'ativa', 'suspensa');
comment on table public.cobranca_servicos_contratacoes is
  'Contratação de um serviço por uma empresa (migration 9141). Snapshots de nome/preço/tokens: o ciclo mensal cobra o snapshot. Escrita só service_role.';

alter table public.cobranca_servicos_contratacoes enable row level security;
drop policy if exists tenant_isolation_cobranca_servicos_contratacoes_select on public.cobranca_servicos_contratacoes;
create policy tenant_isolation_cobranca_servicos_contratacoes_select on public.cobranca_servicos_contratacoes
  for select to authenticated using (organization_id in (select public.fn_user_org_ids()));
revoke all on public.cobranca_servicos_contratacoes from anon, authenticated;
grant select on public.cobranca_servicos_contratacoes to authenticated;
grant select, insert, update, delete on public.cobranca_servicos_contratacoes to service_role;

drop trigger if exists trg_cobranca_servicos_contratacoes_touch on public.cobranca_servicos_contratacoes;
create trigger trg_cobranca_servicos_contratacoes_touch
  before update on public.cobranca_servicos_contratacoes
  for each row execute function public.fn_touch_updated_at();

create table if not exists public.cobranca_servicos_pagamentos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contratacao_id uuid not null references public.cobranca_servicos_contratacoes(id) on delete cascade,
  provedor text not null,
  -- O cliente no provedor: o ciclo mensal cobra de novo sem pedir o documento.
  cliente_ref text,
  pagamento_ref text not null,
  url text,
  valor_cents integer not null check (valor_cents > 0),
  vencimento date not null,
  situacao text not null default 'pendente' check (situacao in ('pendente', 'pago', 'encerrado')),
  efeito_aplicado_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists cobranca_servicos_pagamentos_ref
  on public.cobranca_servicos_pagamentos (provedor, pagamento_ref);
-- Um ciclo tem no máximo UMA cobrança viva. A encerrada (sessão da Stripe
-- expirada em 24h, cobrança apagada ou estornada no Asaas) dá lugar a outra para
-- o MESMO vencimento: sem isso a mensalidade ficava sem cobrança e sem suspensão.
drop index if exists public.cobranca_servicos_pagamentos_ciclo;
create unique index if not exists cobranca_servicos_pagamentos_ciclo_vivo
  on public.cobranca_servicos_pagamentos (contratacao_id, vencimento) where situacao <> 'encerrado';
create index if not exists idx_cobranca_servicos_pagamentos_pendentes
  on public.cobranca_servicos_pagamentos (organization_id) where situacao = 'pendente';
comment on table public.cobranca_servicos_pagamentos is
  'Cobrança avulsa de um ciclo de contratação (migration 9141). situacao vem só da releitura no provedor; efeito_aplicado_em é a guarda de aplicação única. Escrita só service_role.';

alter table public.cobranca_servicos_pagamentos enable row level security;
drop policy if exists tenant_isolation_cobranca_servicos_pagamentos_select on public.cobranca_servicos_pagamentos;
create policy tenant_isolation_cobranca_servicos_pagamentos_select on public.cobranca_servicos_pagamentos
  for select to authenticated using (organization_id in (select public.fn_user_org_ids()));
revoke all on public.cobranca_servicos_pagamentos from anon, authenticated;
grant select on public.cobranca_servicos_pagamentos to authenticated;
grant select, insert, update, delete on public.cobranca_servicos_pagamentos to service_role;

drop trigger if exists trg_cobranca_servicos_pagamentos_touch on public.cobranca_servicos_pagamentos;
create trigger trg_cobranca_servicos_pagamentos_touch
  before update on public.cobranca_servicos_pagamentos
  for each row execute function public.fn_touch_updated_at();

-- O crédito de tokens de um pagamento de serviço é único por pagamento: a
-- reconciliação pode ser repetida sem creditar duas vezes.
alter table public.cobranca_tokens_extras
  add column if not exists servico_pagamento_id uuid references public.cobranca_servicos_pagamentos(id) on delete set null;
create unique index if not exists cobranca_tokens_extras_servico_pagamento
  on public.cobranca_tokens_extras (servico_pagamento_id) where servico_pagamento_id is not null;

-- Aplicar o efeito de um pagamento confirmado numa transação só: a guarda
-- (efeito_aplicado_em), o crédito de tokens e o avanço da contratação entram
-- juntos ou não entram. A linha do pagamento é travada (for update): duas
-- reconciliações concorrentes aplicam uma vez. Devolve 'aplicado' ou 'ja_aplicado'.
create or replace function public.fn_aplicar_efeito_do_servico(p_pagamento uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pag public.cobranca_servicos_pagamentos%rowtype;
  v_con public.cobranca_servicos_contratacoes%rowtype;
begin
  select * into v_pag from public.cobranca_servicos_pagamentos where id = p_pagamento for update;
  if not found then
    raise exception 'servico_pagamento_inexistente' using errcode = 'P0002';
  end if;
  if v_pag.efeito_aplicado_em is not null then
    return 'ja_aplicado';
  end if;
  select * into v_con from public.cobranca_servicos_contratacoes where id = v_pag.contratacao_id for update;
  if not found then
    raise exception 'servico_contratacao_inexistente' using errcode = 'P0002';
  end if;

  update public.cobranca_servicos_pagamentos
     set situacao = 'pago', efeito_aplicado_em = now()
   where id = v_pag.id;

  if v_con.efeito = 'tokens' then
    if v_con.tokens_snapshot is null or v_con.tokens_snapshot <= 0 then
      raise exception 'servico_tokens_sem_quantidade' using errcode = '22023';
    end if;
    insert into public.cobranca_tokens_extras (organization_id, quantidade, origem, motivo, criado_por, servico_pagamento_id)
    values (v_con.organization_id, v_con.tokens_snapshot, 'servico', 'servico:' || v_con.id::text, v_con.criado_por, v_pag.id)
    on conflict (servico_pagamento_id) where servico_pagamento_id is not null do nothing;
  end if;

  if v_con.cobranca = 'mensal' then
    -- Cancelada antes de pagar e paga depois: vale o mês pago, e acaba nele.
    update public.cobranca_servicos_contratacoes
       set situacao = 'ativa',
           proximo_vencimento = greatest(proximo_vencimento, (v_pag.vencimento + interval '1 month')::date),
           cancelar_no_fim = cancelar_no_fim or v_con.situacao = 'cancelada'
     where id = v_con.id;
  else
    -- Único: usuário adicional é vaga permanente; tokens/outro terminam aqui.
    update public.cobranca_servicos_contratacoes
       set situacao = case when v_con.efeito = 'usuario_adicional' then 'ativa' else 'concluida' end
     where id = v_con.id;
  end if;
  return 'aplicado';
end;
$$;
revoke execute on function public.fn_aplicar_efeito_do_servico(uuid) from public, anon, authenticated;
grant execute on function public.fn_aplicar_efeito_do_servico(uuid) to service_role;

-- Assentos adicionais: uma vaga por contratação `usuario_adicional` ativa.
-- Só service_role (como fn_limite_do_plano): com authenticated, qualquer sessão
-- contaria os assentos de uma org alheia passando o uuid.
create or replace function public.fn_assentos_adicionais(p_org uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
    from public.cobranca_servicos_contratacoes c
   where c.organization_id = p_org
     and c.efeito = 'usuario_adicional'
     and c.situacao = 'ativa';
$$;
revoke execute on function public.fn_assentos_adicionais(uuid) from public, anon, authenticated;
grant execute on function public.fn_assentos_adicionais(uuid) to service_role;

-- fn_limite_do_plano: a última definição (0583) + os assentos adicionais quando o
-- plano tem teto de pessoas. Tela (lerLimiteDoPlano) e trigger leem o mesmo número.
create or replace function public.fn_limite_do_plano(p_org uuid, p_recurso text)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_plano public.cobranca_planos%rowtype;
begin
  if p_recurso is null or p_recurso not in ('assentos', 'canais', 'ia_usd_cents') then
    raise exception 'recurso_do_plano_invalido' using errcode = '22023';
  end if;
  if not public.fn_cobranca_ligada() then
    return null;
  end if;
  select p.* into v_plano
    from public.cobranca_assinaturas a
    join public.cobranca_planos p on p.id = a.plano_id
   where a.organization_id = p_org;
  if not found then
    return null;
  end if;
  return case p_recurso
    when 'assentos' then
      case when v_plano.max_assentos is null then null
           else v_plano.max_assentos + public.fn_assentos_adicionais(p_org) end
    when 'canais' then v_plano.max_canais
    else v_plano.teto_ia_usd_cents
  end;
end;
$$;
revoke execute on function public.fn_limite_do_plano(uuid, text) from public, anon, authenticated;
grant execute on function public.fn_limite_do_plano(uuid, text) to service_role;

do $f$ begin perform public.fn_aplicar_travas_de_suporte(); end $f$;

notify pgrst, 'reload schema';
-- ---- fim menu de serviços (migration 9141) ----
