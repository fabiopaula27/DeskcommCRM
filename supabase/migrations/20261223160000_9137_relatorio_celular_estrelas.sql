-- manifest: relatório de atendimento conta resposta do celular (linha "Celular" em atendentes), estrelas da avaliação e service_evaluations.conversa_em (forward-fix das fn_rel_atend_* da 9136)
--
-- Spec: docs/superpowers/specs/2026-12-23-relatorio-celular-estrelas-design.md
-- Espelho idempotente no apêndice do baseline.sql, bloco
-- "-- ---- relatório: celular e estrelas (migration 9137) ----".
--
-- O QUE MUDA em relação às definições da 9136 (o resto vale como lá):
--
-- * RESPOSTA DO CELULAR (fn_rel_atend_msg_celular — a regra mora SÓ aqui):
--   direction = 'outbound' AND sent_via = 'external_device' AND sent_by_user_id is null,
--   com as MESMAS exclusões da resposta humana (reação, mensagem de sistema, histórico
--   importado, campanha). IA ('ai') e automação nunca viram celular: o eco do envio
--   da IA é deduplicado na ingestão e a linha fica com sent_via = 'ai'.
--   LIMITE: a regra confia nessa detecção de eco. Eco de envio da IA/automação/
--   campanha que a ingestão NÃO reconhecer vira linha external_device sem autor e
--   CONTA como celular. Provedor que não marca o eco como external_device fica de fora.
-- * 1ª resposta (fn_rel_atend_primeiras) = 1ª resposta humana OU do celular com
--   sent_at >= 1ª inbound do período. respondente fica NULL quando foi o celular, e a
--   coluna nova via_celular diz isso. Entra nos totais da equipe e por canal; NUNCA soma
--   para atendente.
-- * Visão geral ganha respostas_celular (nº de mensagens do celular no período, no
--   escopo; 0 quando p_user está preenchido — o celular não é de nenhum atendente) e avaliacao = {nota_media, estrelas, avaliadas}, de service_evaluations com
--   conversa_em no período e conversa no escopo. Banco sem a tabela: {null, null, 0}.
-- * Atendentes: cada linha ganha origem = 'equipe' e estrelas; nota por atendente passa
--   a filtrar por conversa_em. Linha extra {user_id: null, origem: 'celular'} quando
--   houve mensagem do celular no período e o filtro p_user está vazio.
-- * Estrelas (fn_rel_atend_estrelas) = round(nota / 20 * 2) / 2, limitado a 0..5.
-- * service_evaluations.conversa_em = sent_at da última mensagem avaliada (gravada pelo
--   app); linhas antigas recebem coalesce(ultima_mensagem_em, created_at). Leitura usa
--   coalesce(conversa_em, ultima_mensagem_em, created_at). Tudo guardado por to_regclass: banco sem a
--   9135 segue sem nota.
--
-- fn_rel_atend_primeiras muda as colunas de retorno: drop + create. As chamadoras são
-- plpgsql (resolvem na execução), então o drop não arrasta dependente.

-- ---- relatório: celular e estrelas (migration 9137) ----

do $do$
begin
  if to_regclass('public.service_evaluations') is not null then
    execute 'alter table public.service_evaluations add column if not exists conversa_em timestamptz';
    execute 'update public.service_evaluations set conversa_em = coalesce(ultima_mensagem_em, created_at) where conversa_em is null';
    execute 'create index if not exists idx_service_evaluations_org_conversa_em
               on public.service_evaluations (organization_id, conversa_em)';
  end if;
end
$do$;

create or replace function public.fn_rel_atend_msg_celular(
  p_direction text, p_sent_via text, p_sent_by uuid, p_type text, p_metadata jsonb
) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
    p_direction = 'outbound'
    and p_sent_via = 'external_device'
    and p_sent_by is null
    and coalesce(p_type, '') not in ('reaction', 'system')
    and coalesce(p_metadata ->> 'historico_importado', '') <> 'true'
    and coalesce(p_metadata ->> 'campaign_id', '') = '',
    false);
$$;
revoke execute on function public.fn_rel_atend_msg_celular(text, text, uuid, text, jsonb) from public, anon;
grant execute on function public.fn_rel_atend_msg_celular(text, text, uuid, text, jsonb) to authenticated, service_role;

create or replace function public.fn_rel_atend_estrelas(p_nota numeric)
returns numeric
language sql immutable set search_path = '' as $$
  select case when p_nota is null then null
    else least(5, greatest(0, round(p_nota / 20 * 2) / 2)) end;
$$;
revoke execute on function public.fn_rel_atend_estrelas(numeric) from public, anon;
grant execute on function public.fn_rel_atend_estrelas(numeric) to authenticated, service_role;

-- Nota média, estrelas e nº de avaliadas no período (por conversa_em), restritas às
-- conversas do escopo. p_por_user = true devolve um objeto { user_id: nota }.
create or replace function public.fn_rel_atend_avaliacoes(
  p_org uuid, p_from timestamptz, p_to timestamptz, p_canal text, p_user uuid, p_setor uuid,
  p_por_user boolean default false
) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v jsonb;
  v_col text;
begin
  if to_regclass('public.service_evaluations') is null then
    return case when p_por_user then '{}'::jsonb
      else jsonb_build_object('nota_media', null, 'estrelas', null, 'avaliadas', 0) end;
  end if;

  v_col := case when exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'service_evaluations' and column_name = 'conversa_em')
    then 'coalesce(se.conversa_em, se.ultima_mensagem_em, se.created_at)'
    else 'coalesce(se.ultima_mensagem_em, se.created_at)' end;

  if p_por_user then
    execute format($q$
      select coalesce(jsonb_object_agg(s.user_id::text, s.nota), '{}'::jsonb)
      from (
        select se.user_id, round(avg(se.nota_geral), 2) as nota
        from public.service_evaluations se
        where se.organization_id = $1 and se.user_id is not null and se.nota_geral is not null
          and %1$s >= $2 and %1$s < $3
          and se.conversation_id in (select e.id from public.fn_rel_atend_escopo($1, $4, $5, $6) e)
        group by se.user_id
      ) s
    $q$, v_col) into v using p_org, p_from, p_to, p_canal, p_user, p_setor;
  else
    execute format($q$
      select jsonb_build_object(
        'nota_media', round(avg(se.nota_geral), 2),
        'estrelas', public.fn_rel_atend_estrelas(avg(se.nota_geral)),
        'avaliadas', count(*))
      from public.service_evaluations se
      where se.organization_id = $1 and se.nota_geral is not null
        and %1$s >= $2 and %1$s < $3
        and se.conversation_id in (select e.id from public.fn_rel_atend_escopo($1, $4, $5, $6) e)
    $q$, v_col) into v using p_org, p_from, p_to, p_canal, p_user, p_setor;
  end if;
  return v;
end;
$$;
revoke execute on function public.fn_rel_atend_avaliacoes(uuid, timestamptz, timestamptz, text, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.fn_rel_atend_avaliacoes(uuid, timestamptz, timestamptz, text, uuid, uuid, boolean) to service_role;

drop function if exists public.fn_rel_atend_primeiras(uuid, timestamptz, timestamptz, text, uuid, uuid);
create function public.fn_rel_atend_primeiras(
  p_org uuid, p_from timestamptz, p_to timestamptz, p_canal text, p_user uuid, p_setor uuid
) returns table (conversation_id uuid, canal text, chegada timestamptz, resposta timestamptz, respondente uuid, via_celular boolean)
language sql stable set search_path = '' as $$
  with esc as (
    select * from public.fn_rel_atend_escopo(p_org, p_canal, p_user, p_setor)
  ),
  ch as (
    select m.conversation_id, min(m.sent_at) as chegada
    from public.messages m
    join esc on esc.id = m.conversation_id
    where m.organization_id = p_org and m.direction = 'inbound'
      and m.sent_at >= p_from and m.sent_at < p_to
    group by m.conversation_id
  )
  select ch.conversation_id, esc.channel, ch.chegada, r.sent_at, r.sent_by_user_id, coalesce(r.celular, false)
  from ch
  join esc on esc.id = ch.conversation_id
  left join lateral (
    select h.sent_at, h.sent_by_user_id,
      public.fn_rel_atend_msg_celular(h.direction, h.sent_via, h.sent_by_user_id, h.type, h.metadata) as celular
    from public.messages h
    where h.organization_id = p_org and h.conversation_id = ch.conversation_id
      and h.sent_at >= ch.chegada
      and (public.fn_rel_atend_msg_humana(h.direction, h.sent_via, h.sent_by_user_id, h.type, h.metadata)
        or public.fn_rel_atend_msg_celular(h.direction, h.sent_via, h.sent_by_user_id, h.type, h.metadata))
    order by h.sent_at, h.id
    limit 1
  ) r on true;
$$;
revoke execute on function public.fn_rel_atend_primeiras(uuid, timestamptz, timestamptz, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.fn_rel_atend_primeiras(uuid, timestamptz, timestamptz, text, uuid, uuid) to service_role;

create or replace function public.fn_rel_atend_visao_geral(
  p_org uuid, p_from timestamptz, p_to timestamptz,
  p_tz text default 'America/Sao_Paulo',
  p_canal text default null, p_user uuid default null, p_setor uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
begin
  perform public.fn_rel_atend_autorizar(p_org);
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception 'invalid_period' using errcode = '22023';
  end if;

  with
    esc as (select * from public.fn_rel_atend_escopo(p_org, p_canal, p_user, p_setor)),
    pr as (select * from public.fn_rel_atend_primeiras(p_org, p_from, p_to, p_canal, p_user, p_setor)),
    fech as (
      select c.id, c.service_closed_at
      from public.conversations c join esc on esc.id = c.id
      where c.organization_id = p_org
        and c.service_closed_at >= p_from and c.service_closed_at < p_to
    ),
    tr as (
      select e.conversation_id
      from public.conversation_assignment_events e join esc on esc.id = e.conversation_id
      where e.organization_id = p_org and e.reason = 'transfer'
        and e.created_at >= p_from and e.created_at < p_to
    ),
    ativ as (
      select pr.conversation_id from pr
      union select fech.id from fech
      union select m.conversation_id from public.messages m join esc on esc.id = m.conversation_id
            where m.organization_id = p_org and m.sent_at >= p_from and m.sent_at < p_to
      union select e.conversation_id from public.conversation_assignment_events e join esc on esc.id = e.conversation_id
            where e.organization_id = p_org and e.created_at >= p_from and e.created_at < p_to
    ),
    n as (
      select
        (select count(*) from ativ) as unicas,
        (select count(*) from pr) as recebidas,
        (select count(*) from fech) as concluidas,
        (select count(distinct conversation_id) from tr) as transferencias,
        (select count(*) from public.conversations c join esc on esc.id = c.id
          where c.organization_id = p_org and c.status in ('open', 'pending', 'claimed', 'ai_handling')) as pendentes,
        -- Com filtro de atendente, o celular não é de ninguém: 0.
        case when p_user is null then
          (select count(*) from public.messages m join esc on esc.id = m.conversation_id
            where m.organization_id = p_org and m.sent_at >= p_from and m.sent_at < p_to
              and public.fn_rel_atend_msg_celular(m.direction, m.sent_via, m.sent_by_user_id, m.type, m.metadata))
        else 0 end as celular
    ),
    t as (
      select
        round(avg(extract(epoch from (resposta - chegada)))) as media,
        round((percentile_cont(0.5) within group (order by extract(epoch from (resposta - chegada))))::numeric) as mediana
      from pr where resposta is not null
    )
  select jsonb_build_object(
    'conversas_unicas', n.unicas,
    'recebidas', n.recebidas,
    'concluidas', n.concluidas,
    'pendentes_agora', n.pendentes,
    'taxa_conclusao', case when n.recebidas > 0 then round(n.concluidas::numeric / n.recebidas, 4) end,
    'transferencias', n.transferencias,
    'taxa_transferencia', case when n.unicas > 0 then round(n.transferencias::numeric / n.unicas, 4) end,
    'primeira_resposta_media_s', t.media,
    'primeira_resposta_mediana_s', t.mediana,
    'respostas_celular', n.celular,
    'avaliacao', public.fn_rel_atend_avaliacoes(p_org, p_from, p_to, p_canal, p_user, p_setor, false),
    'por_dia', coalesce((
      select jsonb_agg(jsonb_build_object('dia', d.dia, 'recebidas', d.recebidas, 'concluidas', d.concluidas) order by d.dia)
      from (
        select dia, sum(r)::int as recebidas, sum(f)::int as concluidas
        from (
          select (chegada at time zone p_tz)::date as dia, 1 as r, 0 as f from pr
          union all
          select (service_closed_at at time zone p_tz)::date, 0, 1 from fech
        ) x group by dia
      ) d
    ), '[]'::jsonb),
    'por_canal', coalesce((
      select jsonb_agg(jsonb_build_object('canal', canal, 'recebidas', total) order by total desc, canal)
      from (select canal, count(*) as total from pr group by canal) s
    ), '[]'::jsonb),
    'por_hora', coalesce((
      select jsonb_agg(jsonb_build_object('hora', hora, 'recebidas', total) order by hora)
      from (select extract(hour from chegada at time zone p_tz)::int as hora, count(*) as total from pr group by 1) s
    ), '[]'::jsonb)
  ) into v
  from n, t;

  return v;
end;
$$;
revoke execute on function public.fn_rel_atend_visao_geral(uuid, timestamptz, timestamptz, text, text, uuid, uuid) from public, anon;
grant execute on function public.fn_rel_atend_visao_geral(uuid, timestamptz, timestamptz, text, text, uuid, uuid) to authenticated, service_role;

create or replace function public.fn_rel_atend_atendentes(
  p_org uuid, p_from timestamptz, p_to timestamptz,
  p_tz text default 'America/Sao_Paulo',
  p_canal text default null, p_user uuid default null, p_setor uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
  v_cel jsonb;
  v_notas jsonb;
begin
  perform public.fn_rel_atend_autorizar(p_org);
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception 'invalid_period' using errcode = '22023';
  end if;

  -- Nota por atendente, pela data da conversa (conversa_em); sem a tabela, '{}'.
  v_notas := public.fn_rel_atend_avaliacoes(p_org, p_from, p_to, p_canal, null, p_setor, true);

  with
    esc as (select * from public.fn_rel_atend_escopo(p_org, p_canal, p_user, p_setor)),
    pr as (select * from public.fn_rel_atend_primeiras(p_org, p_from, p_to, p_canal, p_user, p_setor)),
    ev as (
      select e.*,
        case when e.to_user_id is not null then
          row_number() over (partition by e.conversation_id, (e.to_user_id is not null) order by e.created_at, e.id)
        end as ordem_atrib
      from public.conversation_assignment_events e join esc on esc.id = e.conversation_id
      where e.organization_id = p_org
    ),
    rec as (
      select to_user_id as uid, count(distinct conversation_id) as n from ev
      where to_user_id is not null and ordem_atrib = 1
        and created_at >= p_from and created_at < p_to
      group by 1
    ),
    ass as (
      select to_user_id as uid, count(distinct conversation_id) as n from ev
      where to_user_id is not null and reason in ('claim', 'routing', 'handoff', 'transfer')
        and created_at >= p_from and created_at < p_to
      group by 1
    ),
    trf_f as (
      select from_user_id as uid, count(*) as n from ev
      where reason = 'transfer' and from_user_id is not null
        and created_at >= p_from and created_at < p_to
      group by 1
    ),
    trf_r as (
      select to_user_id as uid, count(*) as n from ev
      where reason = 'transfer' and to_user_id is not null
        and created_at >= p_from and created_at < p_to
      group by 1
    ),
    hum as (
      select m.sent_by_user_id as uid, count(distinct m.conversation_id) as conversas, count(*) as mensagens
      from public.messages m join esc on esc.id = m.conversation_id
      where m.organization_id = p_org and m.sent_at >= p_from and m.sent_at < p_to
        and public.fn_rel_atend_msg_humana(m.direction, m.sent_via, m.sent_by_user_id, m.type, m.metadata)
      group by 1
    ),
    concl as (
      select resp.uid, count(*) as n
      from (
        select coalesce(ult.to_user_id, c.assigned_to_user_id) as uid
        from public.conversations c
        join esc on esc.id = c.id
        left join lateral (
          select e.to_user_id from ev e
          where e.conversation_id = c.id and e.created_at <= c.service_closed_at
          order by e.created_at desc, e.id desc limit 1
        ) ult on true
        where c.organization_id = p_org
          and c.service_closed_at >= p_from and c.service_closed_at < p_to
      ) resp
      where resp.uid is not null
      group by 1
    ),
    pend as (
      select c.assigned_to_user_id as uid, count(*) as n
      from public.conversations c join esc on esc.id = c.id
      where c.organization_id = p_org and c.assigned_to_user_id is not null
        and c.status in ('open', 'pending', 'claimed', 'ai_handling')
      group by 1
    ),
    tempo as (
      select respondente as uid,
        round(avg(extract(epoch from (resposta - chegada)))) as media,
        round((percentile_cont(0.5) within group (order by extract(epoch from (resposta - chegada))))::numeric) as mediana
      from pr where respondente is not null and not via_celular
      group by 1
    ),
    usuarios as (
      select uid from rec union select uid from ass union select uid from trf_f
      union select uid from trf_r union select uid from hum union select uid from concl
      union select uid from pend
    )
  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', u.uid,
      'origem', 'equipe',
      'recebidos', coalesce(rec.n, 0),
      'assumidos', coalesce(ass.n, 0),
      'participacoes', coalesce(hum.conversas, 0),
      'concluidos', coalesce(concl.n, 0),
      'pendentes', coalesce(pend.n, 0),
      'transferencias_feitas', coalesce(trf_f.n, 0),
      'transferencias_recebidas', coalesce(trf_r.n, 0),
      'mensagens_humanas', coalesce(hum.mensagens, 0),
      'primeira_resposta_media_s', tempo.media,
      'primeira_resposta_mediana_s', tempo.mediana,
      'nota_media_avaliacao', (v_notas ->> u.uid::text)::numeric,
      'estrelas', public.fn_rel_atend_estrelas((v_notas ->> u.uid::text)::numeric)
    ) order by coalesce(concl.n, 0) desc, coalesce(ass.n, 0) desc, u.uid), '[]'::jsonb)
  into v
  from usuarios u
  left join rec on rec.uid = u.uid
  left join ass on ass.uid = u.uid
  left join trf_f on trf_f.uid = u.uid
  left join trf_r on trf_r.uid = u.uid
  left join hum on hum.uid = u.uid
  left join concl on concl.uid = u.uid
  left join pend on pend.uid = u.uid
  left join tempo on tempo.uid = u.uid
  where u.uid is not null and (p_user is null or u.uid = p_user);

  -- Linha "Celular (sem atendente)": só sem filtro de atendente e só se houve mensagem.
  if p_user is null then
    with
      esc as (select * from public.fn_rel_atend_escopo(p_org, p_canal, null, p_setor)),
      pr as (select * from public.fn_rel_atend_primeiras(p_org, p_from, p_to, p_canal, null, p_setor)),
      cel as (
        select count(distinct m.conversation_id) as conversas, count(*) as mensagens
        from public.messages m join esc on esc.id = m.conversation_id
        where m.organization_id = p_org and m.sent_at >= p_from and m.sent_at < p_to
          and public.fn_rel_atend_msg_celular(m.direction, m.sent_via, m.sent_by_user_id, m.type, m.metadata)
      ),
      tempo as (
        select
          round(avg(extract(epoch from (resposta - chegada)))) as media,
          round((percentile_cont(0.5) within group (order by extract(epoch from (resposta - chegada))))::numeric) as mediana
        from pr where via_celular
      )
    select case when cel.mensagens > 0 then jsonb_build_object(
        'user_id', null,
        'origem', 'celular',
        'recebidos', 0,
        'assumidos', 0,
        'participacoes', cel.conversas,
        'concluidos', 0,
        'pendentes', 0,
        'transferencias_feitas', 0,
        'transferencias_recebidas', 0,
        'mensagens_humanas', cel.mensagens,
        'primeira_resposta_media_s', tempo.media,
        'primeira_resposta_mediana_s', tempo.mediana,
        'nota_media_avaliacao', null,
        'estrelas', null
      ) end
    into v_cel
    from cel, tempo;

    if v_cel is not null then
      v := v || jsonb_build_array(v_cel);
    end if;
  end if;

  return v;
end;
$$;
revoke execute on function public.fn_rel_atend_atendentes(uuid, timestamptz, timestamptz, text, text, uuid, uuid) from public, anon;
grant execute on function public.fn_rel_atend_atendentes(uuid, timestamptz, timestamptz, text, text, uuid, uuid) to authenticated, service_role;

-- fn_rel_atend_canais: corpo igual ao da 9136. A 1ª resposta por canal já inclui o
-- celular porque vem de fn_rel_atend_primeiras; recriada aqui para o bloco ser a
-- definição completa das funções do relatório depois da 9137.
create or replace function public.fn_rel_atend_canais(
  p_org uuid, p_from timestamptz, p_to timestamptz,
  p_tz text default 'America/Sao_Paulo',
  p_canal text default null, p_user uuid default null, p_setor uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
begin
  perform public.fn_rel_atend_autorizar(p_org);
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception 'invalid_period' using errcode = '22023';
  end if;

  with
    esc as (select * from public.fn_rel_atend_escopo(p_org, p_canal, p_user, p_setor)),
    pr as (select * from public.fn_rel_atend_primeiras(p_org, p_from, p_to, p_canal, p_user, p_setor)),
    fech as (
      select c.id, esc.channel
      from public.conversations c join esc on esc.id = c.id
      where c.organization_id = p_org
        and c.service_closed_at >= p_from and c.service_closed_at < p_to
    ),
    ativ as (
      select pr.conversation_id as id, pr.canal from pr
      union select fech.id, fech.channel from fech
      union select esc.id, esc.channel from public.messages m join esc on esc.id = m.conversation_id
            where m.organization_id = p_org and m.sent_at >= p_from and m.sent_at < p_to
      union select esc.id, esc.channel from public.conversation_assignment_events e join esc on esc.id = e.conversation_id
            where e.organization_id = p_org and e.created_at >= p_from and e.created_at < p_to
    ),
    pend as (
      select esc.channel as canal, count(*) as n
      from public.conversations c join esc on esc.id = c.id
      where c.organization_id = p_org and c.status in ('open', 'pending', 'claimed', 'ai_handling')
      group by 1
    ),
    u as (select canal, count(*) as n from ativ group by 1),
    r as (select canal, count(*) as n from pr group by 1),
    f as (select channel as canal, count(*) as n from fech group by 1),
    tempo as (
      select canal,
        round(avg(extract(epoch from (resposta - chegada)))) as media,
        round((percentile_cont(0.5) within group (order by extract(epoch from (resposta - chegada))))::numeric) as mediana
      from pr where resposta is not null
      group by 1
    ),
    canais as (select canal from u union select canal from pend)
  select coalesce(jsonb_agg(jsonb_build_object(
      'canal', k.canal,
      'conversas_unicas', coalesce(u.n, 0),
      'recebidas', coalesce(r.n, 0),
      'concluidas', coalesce(f.n, 0),
      'pendentes_agora', coalesce(pend.n, 0),
      'primeira_resposta_media_s', tempo.media,
      'primeira_resposta_mediana_s', tempo.mediana
    ) order by coalesce(u.n, 0) desc, k.canal), '[]'::jsonb)
  into v
  from canais k
  left join u on u.canal = k.canal
  left join r on r.canal = k.canal
  left join f on f.canal = k.canal
  left join pend on pend.canal = k.canal
  left join tempo on tempo.canal = k.canal;

  return v;
end;
$$;
revoke execute on function public.fn_rel_atend_canais(uuid, timestamptz, timestamptz, text, text, uuid, uuid) from public, anon;
grant execute on function public.fn_rel_atend_canais(uuid, timestamptz, timestamptz, text, text, uuid, uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
-- ---- fim relatório: celular e estrelas (migration 9137) ----
