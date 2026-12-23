-- manifest: relatório de atendimento (Fase 1) — fn_rel_atend_visao_geral/atendentes/canais (security definer, manager+ ou service_role) e tabela service_report_suggestions
--
-- Spec: docs/superpowers/specs/2026-12-23-relatorio-de-atendimento-design.md
-- Espelho idempotente no apêndice do baseline.sql, bloco
-- "-- ---- relatório de atendimento (migration 9136) ----".
--
-- DEFINIÇÕES (uma fonte só para painel e chat; nenhuma saída leva texto de mensagem):
--
-- * Escopo (fn_rel_atend_escopo): conversations da organização, is_group = false,
--   filtros opcionais channel = p_canal, sector_id = p_setor, e p_user = conversa em que
--   o usuário é o responsável atual (assigned_to_user_id), aparece em
--   conversation_assignment_events (to_user_id/from_user_id) ou mandou resposta humana.
--   Conversa única = conversations.id contada uma vez (count distinct).
-- * RESPOSTA HUMANA (fn_rel_atend_msg_humana — a regra mora SÓ aqui):
--   messages.direction = 'outbound' AND sent_via in ('user','crm','external_device')
--   AND sent_by_user_id is not null AND type not in ('reaction','system')
--   AND metadata.historico_importado <> 'true' AND metadata sem campaign_id (mesma régua
--   do gatilho trg_mensagem_do_vendedor_e_atividade, migration 0686, mais o autor).
--   Fica de fora: IA ('ai'), automação/follow-up ('automation'), sistema/integração
--   ('system'), campanha (metadata.campaign_id), reação, mensagem de sistema,
--   histórico importado e eco do aparelho sem autor identificado.
-- * CANAL = tipo de conexão do channel_sessions da conversa (channel_sessions.provider),
--   com conversations.channel para separar as redes sociais:
--     conversations.channel in ('instagram','facebook') -> 'instagram' / 'facebook' (Messenger);
--     channel_sessions.provider = 'meta_cloud'          -> 'whatsapp_oficial' (API oficial);
--     qualquer outro provider (waha, evolution, ...)   -> 'whatsapp' (extra-oficial);
--     sem channel_session                               -> conversations.channel.
--   p_canal filtra por esse mesmo valor derivado.
-- * Tempo de uma mensagem = messages.sent_at. Tempos corridos, em segundos.
-- * Recebida (equipe/canal) = conversa com a 1ª mensagem inbound DENTRO do período.
-- * 1ª resposta humana = da 1ª inbound do período até a 1ª resposta humana com
--   sent_at >= ela (a resposta da IA no meio é ignorada). Média e mediana
--   (percentile_cont(0.5)); conversa sem resposta humana fica fora das duas.
-- * Concluída = conversations.service_closed_at dentro do período. É o carimbo que
--   fn_service_status grava ao entrar em closed/resolved/archived (migration 0222).
-- * Responsável no encerramento = coalesce(to_user_id do último
--   conversation_assignment_events com created_at <= service_closed_at,
--   conversations.assigned_to_user_id). Se o último evento for uma desatribuição
--   (release, to_user_id nulo), vale o responsável atual da conversa.
-- * Pendente agora = status in ('open','pending','claimed','ai_handling') no momento da
--   chamada, no escopo dos filtros (NÃO recortado pelo período).
-- * transferencias (visão geral) = conversas DISTINTAS com >= 1 evento reason = 'transfer'
--   no período, logo taxa_transferencia = transferencias / conversas_unicas <= 1.
--   No atendente, transferencias_feitas/recebidas contam EVENTOS (from_user_id/to_user_id).
--   taxa_conclusao = concluidas / recebidas.
-- * Conversa única no período = recebida, concluída, com mensagem (qualquer direção) ou
--   com evento de atribuição no período.
-- * Atendente: recebido = 1º evento de atribuição da conversa (to_user_id não nulo) é
--   para ele e cai no período; assumido = conversas com evento claim/routing/handoff/
--   transfer para ele no período; participação = conversas em que mandou >= 1 resposta
--   humana no período; concluído = conversa concluída no período com ele responsável
--   no encerramento; pendente = aberta agora com assigned_to_user_id = ele; 1ª resposta
--   é atribuída a quem deu a 1ª resposta humana; nota = média de
--   service_evaluations.nota_geral (created_at no período), só se a tabela existir.
--
-- Autorização: p_org tem de estar em fn_user_org_ids() E o papel do chamador nela ser
-- manager ou admin — ou a chamada vir com o papel service_role. "Papel service_role" é
-- lido dos GUCs do PostgREST: request.jwt.claim.role ou request.jwt.claims->>'role'
-- (o admin client do servidor manda o JWT da service key, cujo role é service_role).
-- Sessão psql/superusuário sem esses GUCs NÃO passa: cai na checagem de membro. As funções são
-- security definer (somam a equipe inteira, o que a RLS de agent não deixaria), por
-- isso o papel é checado aqui e não só na rota.

-- ---- relatório de atendimento (migration 9136) ----

create or replace function public.fn_rel_atend_msg_humana(
  p_direction text, p_sent_via text, p_sent_by uuid, p_type text, p_metadata jsonb
) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
    p_direction = 'outbound'
    and p_sent_via in ('user', 'crm', 'external_device')
    and p_sent_by is not null
    and coalesce(p_type, '') not in ('reaction', 'system')
    and coalesce(p_metadata ->> 'historico_importado', '') <> 'true'
    and coalesce(p_metadata ->> 'campaign_id', '') = '',
    false);
$$;
revoke execute on function public.fn_rel_atend_msg_humana(text, text, uuid, text, jsonb) from public, anon;
grant execute on function public.fn_rel_atend_msg_humana(text, text, uuid, text, jsonb) to authenticated, service_role;

create or replace function public.fn_rel_atend_autorizar(p_org uuid)
returns void
language plpgsql stable set search_path = '' as $$
declare
  v_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
begin
  if p_org is null then
    raise exception 'org_required' using errcode = '22023';
  end if;
  if v_role = 'service_role' then
    return;
  end if;
  if p_org not in (select public.fn_user_org_ids())
     or coalesce(public.fn_user_role_in_org(p_org), '') not in ('manager', 'admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;
revoke execute on function public.fn_rel_atend_autorizar(uuid) from public, anon, authenticated;
grant execute on function public.fn_rel_atend_autorizar(uuid) to service_role;

create or replace function public.fn_rel_atend_escopo(
  p_org uuid, p_canal text, p_user uuid, p_setor uuid
) returns table (id uuid, channel text)
language sql stable set search_path = '' as $$
  select c.id, k.canal
  from public.conversations c
  left join public.channel_sessions cs
    on cs.id = c.channel_session_id and cs.organization_id = c.organization_id
  cross join lateral (
    select case
      when c.channel in ('instagram', 'facebook') then c.channel
      when cs.provider = 'meta_cloud' then 'whatsapp_oficial'
      when cs.provider is not null then 'whatsapp'
      else coalesce(c.channel, 'whatsapp')
    end as canal
  ) k
  where c.organization_id = p_org
    and not c.is_group
    and (p_canal is null or k.canal = p_canal)
    and (p_setor is null or c.sector_id = p_setor)
    and (
      p_user is null
      or c.assigned_to_user_id = p_user
      or exists (
        select 1 from public.conversation_assignment_events e
        where e.organization_id = p_org and e.conversation_id = c.id
          and (e.to_user_id = p_user or e.from_user_id = p_user))
      or exists (
        select 1 from public.messages m
        where m.organization_id = p_org and m.conversation_id = c.id
          and m.sent_by_user_id = p_user
          and public.fn_rel_atend_msg_humana(m.direction, m.sent_via, m.sent_by_user_id, m.type, m.metadata))
    );
$$;
revoke execute on function public.fn_rel_atend_escopo(uuid, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.fn_rel_atend_escopo(uuid, text, uuid, uuid) to service_role;

create or replace function public.fn_rel_atend_primeiras(
  p_org uuid, p_from timestamptz, p_to timestamptz, p_canal text, p_user uuid, p_setor uuid
) returns table (conversation_id uuid, canal text, chegada timestamptz, resposta timestamptz, respondente uuid)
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
  select ch.conversation_id, esc.channel, ch.chegada, r.sent_at, r.sent_by_user_id
  from ch
  join esc on esc.id = ch.conversation_id
  left join lateral (
    select h.sent_at, h.sent_by_user_id
    from public.messages h
    where h.organization_id = p_org and h.conversation_id = ch.conversation_id
      and h.sent_at >= ch.chegada
      and public.fn_rel_atend_msg_humana(h.direction, h.sent_via, h.sent_by_user_id, h.type, h.metadata)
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
          where c.organization_id = p_org and c.status in ('open', 'pending', 'claimed', 'ai_handling')) as pendentes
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
  v_notas jsonb := '{}'::jsonb;
begin
  perform public.fn_rel_atend_autorizar(p_org);
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception 'invalid_period' using errcode = '22023';
  end if;

  -- A tabela de avaliações vem da migration 9135; banco sem ela segue sem nota.
  if to_regclass('public.service_evaluations') is not null then
    execute $q$
      select coalesce(jsonb_object_agg(s.user_id::text, s.nota), '{}'::jsonb)
      from (
        select se.user_id, round(avg(se.nota_geral), 2) as nota
        from public.service_evaluations se
        where se.organization_id = $1 and se.user_id is not null and se.nota_geral is not null
          and se.created_at >= $2 and se.created_at < $3
          and se.conversation_id in (select e.id from public.fn_rel_atend_escopo($1, $4, null, $5) e)
        group by se.user_id
      ) s
    $q$ into v_notas using p_org, p_from, p_to, p_canal, p_setor;
  end if;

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
      from pr where respondente is not null
      group by 1
    ),
    usuarios as (
      select uid from rec union select uid from ass union select uid from trf_f
      union select uid from trf_r union select uid from hum union select uid from concl
      union select uid from pend
    )
  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', u.uid,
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
      'nota_media_avaliacao', (v_notas ->> u.uid::text)::numeric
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

  return v;
end;
$$;
revoke execute on function public.fn_rel_atend_atendentes(uuid, timestamptz, timestamptz, text, text, uuid, uuid) from public, anon;
grant execute on function public.fn_rel_atend_atendentes(uuid, timestamptz, timestamptz, text, text, uuid, uuid) to authenticated, service_role;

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

-- Sugestões da IA sobre o relatório: escritas só pelo servidor (service_role),
-- lidas pela organização. Sem texto de mensagem: `itens` guarda as sugestões.
create table if not exists public.service_report_suggestions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  periodo_from timestamptz not null,
  periodo_to timestamptz not null,
  filtros jsonb not null default '{}'::jsonb,
  itens jsonb not null default '[]'::jsonb,
  modelo text,
  input_tokens integer,
  output_tokens integer,
  cost_usd_micros bigint,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint service_report_suggestions_itens_array check (jsonb_typeof(itens) = 'array')
);

create index if not exists idx_service_report_suggestions_org_created
  on public.service_report_suggestions (organization_id, created_at desc);

alter table public.service_report_suggestions enable row level security;

drop policy if exists tenant_isolation_service_report_suggestions_all on public.service_report_suggestions;
create policy tenant_isolation_service_report_suggestions_all on public.service_report_suggestions
  for all using (organization_id in (select public.fn_user_org_ids()))
  with check (organization_id in (select public.fn_user_org_ids()));

revoke insert, update, delete, truncate on public.service_report_suggestions from anon, authenticated;
revoke select on public.service_report_suggestions from anon;
grant select on public.service_report_suggestions to authenticated;
grant select, insert, update, delete on public.service_report_suggestions to service_role;

notify pgrst, 'reload schema';
-- ---- fim relatório de atendimento (migration 9136) ----
