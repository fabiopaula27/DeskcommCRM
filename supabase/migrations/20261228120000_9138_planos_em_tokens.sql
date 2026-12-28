-- manifest: planos em tokens de IA — cobranca_planos.tokens_ia_mes, llm_calls.chave_da_instalacao, livro cobranca_tokens_extras, ciclos cobranca_tokens_ciclos, fn_saldo_de_tokens e fn_saldo_de_tokens_leitura (service_role), fn_cobranca_avisar_tokens (aviso 80%/100% na Central)
--
-- Spec: docs/superpowers/specs/2026-12-28-planos-em-tokens-design.md (Decisões do construtor).
-- Espelho idempotente no apêndice do baseline.sql, bloco
-- "-- ---- planos em tokens (migration 9138) ----" (antes da VARREDURA anon).
--
-- Extras disponíveis = créditos − Σ débito dos ciclos fechados − débito do ciclo atual.
-- O débito de um ciclo = min(excedente sobre a cota, extras disponíveis então); é gravado
-- em cobranca_tokens_ciclos quando fn_saldo_de_tokens percebe que o ciclo virou
-- (fechamento preguiçoso, sem cron): o gate chama a função antes de toda chamada com a
-- chave da instalação, então todo ciclo com consumo é visto aberto.

alter table public.cobranca_planos add column if not exists tokens_ia_mes bigint;
alter table public.cobranca_planos drop constraint if exists cobranca_planos_tokens_ia_mes_check;
update public.cobranca_planos set tokens_ia_mes = null where tokens_ia_mes is not null and tokens_ia_mes < 1;
alter table public.cobranca_planos add constraint cobranca_planos_tokens_ia_mes_check check (tokens_ia_mes >= 1);
comment on column public.cobranca_planos.tokens_ia_mes is
  'Cota mensal de tokens de IA (input+output+cache_read+cache_write) das chamadas com a chave da instalação. null = sem limite (migration 9138).';

-- Sem backfill: o histórico fica false e só conta o que runModelCall gravar daqui em diante.
alter table public.llm_calls add column if not exists chave_da_instalacao boolean not null default false;
create index if not exists idx_llm_calls_org_chave_da_instalacao
  on public.llm_calls (organization_id, created_at) where chave_da_instalacao;

-- Livro de créditos: só créditos (positivos; negativos = estorno do admin). O débito é calculado.
create table if not exists public.cobranca_tokens_extras (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  quantidade bigint not null check (quantidade <> 0),
  origem text not null check (origem in ('admin', 'servico')),
  motivo text,
  criado_por uuid,
  created_at timestamptz not null default now()
);
-- Teto de sanidade por lançamento (|q| <= 1e15): a soma em bigint nunca transborda
-- e um dígito a mais digitado pelo admin não vira saldo absurdo. Idempotente.
alter table public.cobranca_tokens_extras drop constraint if exists cobranca_tokens_extras_quantidade_teto_check;
alter table public.cobranca_tokens_extras add constraint cobranca_tokens_extras_quantidade_teto_check
  check (quantidade between -1000000000000000 and 1000000000000000);
create index if not exists idx_cobranca_tokens_extras_org
  on public.cobranca_tokens_extras (organization_id, created_at);
comment on table public.cobranca_tokens_extras is
  'Créditos de tokens extras por empresa (migration 9138). Acumulam, não vencem. Só service_role; o débito é calculado por fn_saldo_de_tokens.';
alter table public.cobranca_tokens_extras enable row level security;
revoke all on public.cobranca_tokens_extras from anon, authenticated;
grant select, insert, update, delete on public.cobranca_tokens_extras to service_role;

-- Ciclos vistos por fn_saldo_de_tokens. Ao fechar, `debito_extras` grava quanto do
-- excedente sobre a cota saiu dos extras (nunca mais que o saldo de extras de então:
-- excedente sem extras zera no ciclo seguinte, não vira dívida).
create table if not exists public.cobranca_tokens_ciclos (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  inicio_do_ciclo timestamptz not null,
  fim_do_ciclo timestamptz not null,
  cota bigint,
  usado bigint,
  debito_extras bigint,
  fechado_em timestamptz,
  primary key (organization_id, inicio_do_ciclo)
);
comment on table public.cobranca_tokens_ciclos is
  'Ciclos de cota de tokens vistos por fn_saldo_de_tokens (migration 9138); fechado_em nulo = ciclo aberto. Só service_role.';
alter table public.cobranca_tokens_ciclos enable row level security;
revoke all on public.cobranca_tokens_ciclos from anon, authenticated;
grant select, insert, update, delete on public.cobranca_tokens_ciclos to service_role;

-- Ciclo = mês corrente ancorado no vencimento (proximo_vencimento; em trial, trial_ate;
-- sem nenhum, a criação da assinatura). Plano anual também tem cota MENSAL.
-- Sem assinatura ou plano sem tokens_ia_mes = ilimitado (restante null).
create or replace function public.fn_saldo_de_tokens(p_org uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ass record;
  v_cota bigint;
  v_ancora timestamptz;
  v_i int;
  v_inicio timestamptz;
  v_fim timestamptz;
  v_inicio_efetivo timestamptz;
  v_c record;
  v_usado bigint;
  v_creditos bigint;
  v_debitos bigint;
  v_debito_atual bigint;
  v_extras bigint;
  v_ultimo_fim timestamptz;
begin
  select a.estado, a.trial_ate, a.proximo_vencimento, a.created_at, p.tokens_ia_mes
    into v_ass
    from public.cobranca_assinaturas a
    join public.cobranca_planos p on p.id = a.plano_id
   where a.organization_id = p_org;

  if not found then
    return jsonb_build_object(
      'cota_plano', null, 'usado_no_ciclo', 0,
      'extras_disponiveis', greatest(0, coalesce((select sum(quantidade) from public.cobranca_tokens_extras where organization_id = p_org), 0)),
      'restante', null, 'inicio_do_ciclo', null, 'fim_do_ciclo', null);
  end if;

  v_cota := v_ass.tokens_ia_mes;
  v_ancora := coalesce(
    case when v_ass.estado = 'trial' then v_ass.trial_ate end,
    v_ass.proximo_vencimento, v_ass.trial_ate, v_ass.created_at);

  -- menor i com ancora + i meses > now()
  v_i := floor(extract(epoch from (now() - v_ancora)) / (31 * 86400))::int;
  while v_ancora + make_interval(months => v_i) <= now() loop
    v_i := v_i + 1;
  end loop;
  while v_ancora + make_interval(months => v_i - 1) > now() loop
    v_i := v_i - 1;
  end loop;
  v_fim := v_ancora + make_interval(months => v_i);
  v_inicio := v_ancora + make_interval(months => v_i - 1);

  -- Fecha, em ordem, os ciclos abertos que não são o atual. Se a âncora mudou
  -- (trial → paga), o antigo termina onde o atual começa.
  for v_c in
    select * from public.cobranca_tokens_ciclos
     where organization_id = p_org and fechado_em is null and inicio_do_ciclo <> v_inicio
     order by inicio_do_ciclo
     for update
  loop
    -- A âncora RECUOU (ex.: trial → paga com vencimento antes do fim do trial): este
    -- ciclo aberto começou DEPOIS do início do atual. Fechá-lo com comprimento zero
    -- (o que se fazia antes) gravava fim = início antigo, e o ciclo atual passava a
    -- contar só a partir dali — o trecho [início novo, início antigo) não era contado
    -- em ciclo nenhum. Agora a linha sai (ainda não debitou nada) e o ciclo atual conta
    -- desde o fim do último ciclo FECHADO (≤ início antigo) ou desde o seu início:
    -- todo token de llm_calls depois do último fechamento entra exatamente uma vez.
    if v_c.inicio_do_ciclo > v_inicio then
      delete from public.cobranca_tokens_ciclos
       where organization_id = p_org and inicio_do_ciclo = v_c.inicio_do_ciclo;
      continue;
    end if;
    select coalesce(sum(l.input_tokens::bigint + l.output_tokens + l.cache_read_tokens + l.cache_write_tokens), 0)
      into v_usado
      from public.llm_calls l
     where l.organization_id = p_org and l.chave_da_instalacao
       and l.created_at >= v_c.inicio_do_ciclo
       and l.created_at < least(v_c.fim_do_ciclo, greatest(v_c.inicio_do_ciclo, v_inicio));
    select coalesce(sum(quantidade), 0) into v_creditos
      from public.cobranca_tokens_extras
     where organization_id = p_org and created_at < v_c.fim_do_ciclo;
    select coalesce(sum(debito_extras), 0) into v_debitos
      from public.cobranca_tokens_ciclos
     where organization_id = p_org and fechado_em is not null;
    update public.cobranca_tokens_ciclos
       set usado = v_usado,
           fim_do_ciclo = least(v_c.fim_do_ciclo, greatest(v_c.inicio_do_ciclo, v_inicio)),
           debito_extras = case when v_c.cota is null then 0
                                else least(greatest(0, v_usado - v_c.cota), greatest(0, v_creditos - v_debitos)) end,
           fechado_em = now()
     where organization_id = p_org and inicio_do_ciclo = v_c.inicio_do_ciclo;
  end loop;

  -- O ciclo atual leva a cota do plano de AGORA (troca de plano vale na hora).
  insert into public.cobranca_tokens_ciclos (organization_id, inicio_do_ciclo, fim_do_ciclo, cota)
  values (p_org, v_inicio, v_fim, v_cota)
  on conflict (organization_id, inicio_do_ciclo)
  do update set fim_do_ciclo = excluded.fim_do_ciclo, cota = excluded.cota, fechado_em = null;

  -- Não conta duas vezes o trecho que um ciclo fechado já contou (nem pula o que
  -- nenhum contou: ver o recuo de âncora no laço acima).
  select max(fim_do_ciclo) into v_ultimo_fim
    from public.cobranca_tokens_ciclos
   where organization_id = p_org and fechado_em is not null and fim_do_ciclo <= v_fim;
  v_inicio_efetivo := greatest(v_inicio, coalesce(v_ultimo_fim, v_inicio));

  select coalesce(sum(l.input_tokens::bigint + l.output_tokens + l.cache_read_tokens + l.cache_write_tokens), 0)
    into v_usado
    from public.llm_calls l
   where l.organization_id = p_org and l.chave_da_instalacao
     and l.created_at >= v_inicio_efetivo and l.created_at < v_fim;

  select coalesce(sum(quantidade), 0) into v_creditos
    from public.cobranca_tokens_extras where organization_id = p_org;
  select coalesce(sum(debito_extras), 0) into v_debitos
    from public.cobranca_tokens_ciclos where organization_id = p_org and fechado_em is not null;

  v_extras := greatest(0, v_creditos - v_debitos);
  v_debito_atual := case when v_cota is null then 0 else least(greatest(0, v_usado - v_cota), v_extras) end;
  v_extras := v_extras - v_debito_atual;

  return jsonb_build_object(
    'cota_plano', v_cota,
    'usado_no_ciclo', v_usado,
    'extras_disponiveis', v_extras,
    'restante', case when v_cota is null then null else greatest(0, v_cota - v_usado) + v_extras end,
    'inicio_do_ciclo', v_inicio,
    'fim_do_ciclo', v_fim);
end;
$$;
revoke execute on function public.fn_saldo_de_tokens(uuid) from public, anon, authenticated;
grant execute on function public.fn_saldo_de_tokens(uuid) to service_role;

-- Leitura SEM escrita, para as telas (faixa do topo, barra da Cobrança, coluna do painel
-- do dono): mesmo formato e mesma conta de fn_saldo_de_tokens, mas os ciclos abertos que
-- já viraram são fechados só em memória — nenhum upsert, nenhum lock. Quem grava o ciclo
-- é o gate (runModelCall) e a rodada diária.
create or replace function public.fn_saldo_de_tokens_leitura(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ass record;
  v_cota bigint;
  v_ancora timestamptz;
  v_i int;
  v_inicio timestamptz;
  v_fim timestamptz;
  v_fim_c timestamptz;
  v_c record;
  v_usado bigint;
  v_creditos bigint;
  v_debitos bigint;
  v_debito_c bigint;
  v_extras bigint;
  v_ultimo_fim timestamptz;
begin
  select a.estado, a.trial_ate, a.proximo_vencimento, a.created_at, p.tokens_ia_mes
    into v_ass
    from public.cobranca_assinaturas a
    join public.cobranca_planos p on p.id = a.plano_id
   where a.organization_id = p_org;

  if not found then
    return jsonb_build_object(
      'cota_plano', null, 'usado_no_ciclo', 0,
      'extras_disponiveis', greatest(0, coalesce((select sum(quantidade) from public.cobranca_tokens_extras where organization_id = p_org), 0)),
      'restante', null, 'inicio_do_ciclo', null, 'fim_do_ciclo', null);
  end if;

  v_cota := v_ass.tokens_ia_mes;
  v_ancora := coalesce(
    case when v_ass.estado = 'trial' then v_ass.trial_ate end,
    v_ass.proximo_vencimento, v_ass.trial_ate, v_ass.created_at);

  v_i := floor(extract(epoch from (now() - v_ancora)) / (31 * 86400))::int;
  while v_ancora + make_interval(months => v_i) <= now() loop
    v_i := v_i + 1;
  end loop;
  while v_ancora + make_interval(months => v_i - 1) > now() loop
    v_i := v_i - 1;
  end loop;
  v_fim := v_ancora + make_interval(months => v_i);
  v_inicio := v_ancora + make_interval(months => v_i - 1);

  -- Como em fn_saldo_de_tokens: durante o fechamento, os débitos já gravados contam todos.
  select coalesce(sum(debito_extras), 0) into v_debitos
    from public.cobranca_tokens_ciclos where organization_id = p_org and fechado_em is not null;

  -- Fechamento em memória dos abertos que viraram (o recuo de âncora os descarta).
  for v_c in
    select * from public.cobranca_tokens_ciclos
     where organization_id = p_org and fechado_em is null and inicio_do_ciclo < v_inicio
     order by inicio_do_ciclo
  loop
    v_fim_c := least(v_c.fim_do_ciclo, greatest(v_c.inicio_do_ciclo, v_inicio));
    select coalesce(sum(l.input_tokens::bigint + l.output_tokens + l.cache_read_tokens + l.cache_write_tokens), 0)
      into v_usado
      from public.llm_calls l
     where l.organization_id = p_org and l.chave_da_instalacao
       and l.created_at >= v_c.inicio_do_ciclo and l.created_at < v_fim_c;
    select coalesce(sum(quantidade), 0) into v_creditos
      from public.cobranca_tokens_extras
     where organization_id = p_org and created_at < v_c.fim_do_ciclo;
    v_debito_c := case when v_c.cota is null then 0
                       else least(greatest(0, v_usado - v_c.cota), greatest(0, v_creditos - v_debitos)) end;
    v_debitos := v_debitos + v_debito_c;
    if v_fim_c <= v_fim then
      v_ultimo_fim := greatest(v_ultimo_fim, v_fim_c);
    end if;
  end loop;

  -- Um ciclo FECHADO com o mesmo início do atual seria reaberto pela escrita: o débito
  -- dele não vale e o fim dele não delimita.
  v_debitos := v_debitos - coalesce((select debito_extras from public.cobranca_tokens_ciclos
                                      where organization_id = p_org and inicio_do_ciclo = v_inicio
                                        and fechado_em is not null), 0);
  select greatest(v_ultimo_fim, max(fim_do_ciclo)) into v_ultimo_fim
    from public.cobranca_tokens_ciclos
   where organization_id = p_org and fechado_em is not null and fim_do_ciclo <= v_fim
     and inicio_do_ciclo <> v_inicio;

  select coalesce(sum(l.input_tokens::bigint + l.output_tokens + l.cache_read_tokens + l.cache_write_tokens), 0)
    into v_usado
    from public.llm_calls l
   where l.organization_id = p_org and l.chave_da_instalacao
     and l.created_at >= greatest(v_inicio, coalesce(v_ultimo_fim, v_inicio)) and l.created_at < v_fim;

  select coalesce(sum(quantidade), 0) into v_creditos
    from public.cobranca_tokens_extras where organization_id = p_org;

  v_extras := greatest(0, v_creditos - v_debitos);
  v_extras := v_extras - case when v_cota is null then 0 else least(greatest(0, v_usado - v_cota), v_extras) end;

  return jsonb_build_object(
    'cota_plano', v_cota,
    'usado_no_ciclo', v_usado,
    'extras_disponiveis', v_extras,
    'restante', case when v_cota is null then null else greatest(0, v_cota - v_usado) + v_extras end,
    'inicio_do_ciclo', v_inicio,
    'fim_do_ciclo', v_fim);
end;
$$;
revoke execute on function public.fn_saldo_de_tokens_leitura(uuid) from public, anon, authenticated;
grant execute on function public.fn_saldo_de_tokens_leitura(uuid) to service_role;

-- Aviso de tokens (80% e 100%): um por organização por CICLO e por limiar. A Central
-- guarda o item como kind 'cobranca' (já no CHECK; nenhum kind novo), com ref_kind
-- 'tokens_ia_80' / 'tokens_ia_100' e ref_id = a organização. A trava consultiva por
-- org (chave 2285, vizinha da 2284 do teto de IA em dólar) faz do "já avisei neste
-- ciclo?" e do INSERT uma coisa só — o gate e a rodada diária podem correr juntos.
create or replace function public.fn_cobranca_avisar_tokens(p_org uuid, p_limiar int, p_inicio_do_ciclo timestamptz, p_titulo text, p_corpo text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_ref text;
begin
  if p_limiar not in (80, 100) then
    raise exception 'fn_cobranca_avisar_tokens: limiar % fora do vocabulário (80, 100)', p_limiar using errcode = '22023';
  end if;
  v_ref := 'tokens_ia_' || p_limiar::text;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text, 2285));
  if exists (select 1 from public.agent_inbox_items
              where organization_id = p_org and kind = 'cobranca' and ref_kind = v_ref
                and created_at >= p_inicio_do_ciclo) then
    return false;
  end if;
  insert into public.agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
  values (p_org, 'cobranca', case when p_limiar = 100 then 'critical' else 'warn' end, p_titulo, p_corpo, v_ref, p_org);
  return true;
end;
$$;
revoke execute on function public.fn_cobranca_avisar_tokens(uuid, int, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.fn_cobranca_avisar_tokens(uuid, int, timestamptz, text, text) to service_role;

notify pgrst, 'reload schema';
