-- manifest: **Reunião em grupo + telefone do atendente.** Cria `calendar_meeting_groups` e `calendar_meeting_group_users` (RLS de leitura por tenant; escrita só pela função), `calendar_appointments.meeting_group_id` e `.google_publish_disabled` (linhas extras do grupo nunca vão ao Google: `needs_google_push` é recriada com `and not google_publish_disabled`, junto das duas views que a leem e do índice parcial), reuso de `user_organizations.whatsapp_e164` (já existente) como telefone do atendente, `config_aviso_de_agendamento.atendente_enabled/atendente_template`, tipo `atendente` em `entregas_de_aviso_de_agendamento`, e a `security definer` `fn_calendar_meeting_group_create` (só service_role) que clona a linha principal uma vez por contato extra. O índice de exclusividade `calendar_appointments_sem_duplicata_idx` passa a ignorar as linhas extras (mesmo dono e instante da principal, por desenho).

-- ---- reunião em grupo e telefone do atendente (migration 9120) ----

-- 1 · grupo
create table if not exists public.calendar_meeting_groups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  primary_appointment_id uuid not null references public.calendar_appointments(id) on delete cascade,
  created_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists calendar_meeting_groups_org_idx on public.calendar_meeting_groups(organization_id);
create unique index if not exists calendar_meeting_groups_primary_key on public.calendar_meeting_groups(primary_appointment_id);
alter table public.calendar_meeting_groups enable row level security;
drop policy if exists tenant_isolation_calendar_meeting_groups_all on public.calendar_meeting_groups;
drop policy if exists tenant_isolation_calendar_meeting_groups_select on public.calendar_meeting_groups;
-- Só leitura pelo PostgREST: a escrita é da função abaixo (service_role).
create policy tenant_isolation_calendar_meeting_groups_select on public.calendar_meeting_groups
  for select using (organization_id in (select public.fn_user_org_ids()));
revoke insert, update, delete, truncate on public.calendar_meeting_groups from anon, authenticated;

-- 2 · colunas no agendamento
alter table public.calendar_appointments
  add column if not exists meeting_group_id uuid references public.calendar_meeting_groups(id) on delete set null;
alter table public.calendar_appointments
  add column if not exists google_publish_disabled boolean not null default false;
create index if not exists calendar_appointments_meeting_group_idx
  on public.calendar_appointments(meeting_group_id) where meeting_group_id is not null;

-- 3 · usuários da equipe no grupo
create table if not exists public.calendar_meeting_group_users (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  group_id uuid not null references public.calendar_meeting_groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (group_id, user_id)
);
create index if not exists calendar_meeting_group_users_org_idx on public.calendar_meeting_group_users(organization_id);
create index if not exists calendar_meeting_group_users_user_idx on public.calendar_meeting_group_users(user_id);
alter table public.calendar_meeting_group_users enable row level security;
drop policy if exists tenant_isolation_calendar_meeting_group_users_all on public.calendar_meeting_group_users;
drop policy if exists tenant_isolation_calendar_meeting_group_users_select on public.calendar_meeting_group_users;
create policy tenant_isolation_calendar_meeting_group_users_select on public.calendar_meeting_group_users
  for select using (organization_id in (select public.fn_user_org_ids()));
revoke insert, update, delete, truncate on public.calendar_meeting_group_users from anon, authenticated;

-- 4 · telefone WhatsApp do atendente: NÃO se cria coluna. O número pessoal do
-- membro já existe em `user_organizations.whatsapp_e164` (CHECK E.164
-- `user_organizations_whatsapp_e164_valido`, aviso de caso modo `responsavel`).
-- Uma segunda coluna seria duplicação sem fonte da verdade (anti-pattern 2).

-- 5 · config do aviso ao atendente
alter table public.config_aviso_de_agendamento add column if not exists atendente_enabled boolean not null default false;
alter table public.config_aviso_de_agendamento add column if not exists atendente_template text;

-- 6 · entrega do aviso ao atendente (tipo novo)
alter table public.entregas_de_aviso_de_agendamento
  drop constraint if exists entregas_de_aviso_de_agendamento_tipo_check;
alter table public.entregas_de_aviso_de_agendamento
  add constraint entregas_de_aviso_de_agendamento_tipo_check
  check (tipo in ('aviso', 'resumo', 'atendente'));
alter table public.entregas_de_aviso_de_agendamento
  drop constraint if exists entregas_de_aviso_de_agendamento_forma_check;
alter table public.entregas_de_aviso_de_agendamento
  add constraint entregas_de_aviso_de_agendamento_forma_check
  check (
    (tipo = 'aviso' and event_id is not null and evento is not null and dia is null)
    or (tipo = 'resumo' and dia is not null and event_id is null and appointment_id is null and evento is null)
    or (tipo = 'atendente' and event_id is not null and dia is null)
  );

-- 7 · `needs_google_push` ignora linha extra. Mesmo desenho da 0225: a coluna
-- gerada só é trocada quando a expressão ainda não conhece a flag; as duas
-- views que a leem e o índice parcial saem e voltam no mesmo bloco.
do $$
begin
  if not exists (
    select 1 from pg_attribute a
    join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where a.attrelid = 'public.calendar_appointments'::regclass
      and a.attname = 'needs_google_push' and not a.attisdropped
      and pg_get_expr(d.adbin, d.adrelid) ilike '%google_publish_disabled%'
  ) then
    drop index if exists public.calendar_appointments_pendente_no_google_idx;
    drop view if exists public.calendar_service_google_candidates;
    drop view if exists public.calendar_google_reconcilable_appointments;
    alter table public.calendar_appointments drop column if exists needs_google_push;
    alter table public.calendar_appointments add column needs_google_push boolean generated always as
     (google_local_revision>google_synced_local_revision and google_conflict is null and not google_publish_disabled) stored;
  end if;
end
$$;
create index if not exists calendar_appointments_pendente_no_google_idx
 on public.calendar_appointments(google_next_attempt_at) where needs_google_push and owner_user_id is not null;

create or replace view public.calendar_google_reconcilable_appointments with (security_invoker=true) as
 select a.* from public.calendar_appointments a where not exists(
  select 1 from public.contacts c where c.organization_id=a.organization_id and c.id=a.contact_id and c.is_anonymized);
revoke all on public.calendar_google_reconcilable_appointments from public,anon,authenticated;
grant select on public.calendar_google_reconcilable_appointments to service_role;

-- Cópia da ÚLTIMA definição (0650+), mais a recusa explícita de linha extra.
create or replace view public.calendar_service_google_candidates with (security_invoker=true) as
 select a.id,a.organization_id,
  case when a.service_occurrence_id is null and not a.service_block then a.owner_user_id else coalesce(link.user_id,dest.user_id) end owner_user_id,
  a.needs_google_push,a.google_event_id,a.google_conflict,a.google_next_attempt_at
 from public.calendar_appointments a
 left join public.calendar_connections link on link.organization_id=a.organization_id and link.id=a.google_connection_id
 left join public.calendar_connection_calendars k on k.organization_id=a.organization_id and k.id=a.service_destination_calendar_id
 left join public.calendar_connections dest on dest.organization_id=k.organization_id and dest.id=k.connection_id
 where ((a.service_occurrence_id is null and not a.service_block) or a.service_publication_mode<>'none')
  and not a.google_publish_disabled
  and not exists(select 1 from public.contacts c where c.organization_id=a.organization_id and c.id=a.contact_id and c.is_anonymized);
revoke all on public.calendar_service_google_candidates from public,anon,authenticated;
grant select on public.calendar_service_google_candidates to service_role;

-- 8 · exclusividade do dono: a linha extra repete dono e instante da principal
-- por desenho; quem guarda a agenda do atendente é a principal.
do $$
begin
  if not exists (select 1 from pg_indexes where schemaname='public'
      and indexname='calendar_appointments_sem_duplicata_idx' and indexdef ilike '%google_publish_disabled%') then
    drop index if exists public.calendar_appointments_sem_duplicata_idx;
    create unique index calendar_appointments_sem_duplicata_idx on public.calendar_appointments(organization_id,owner_user_id,starts_at)
      where status in ('pending','confirmed') and owner_user_id is not null and not service_block
        and coalesce(service_booking_mode,'individual')='individual' and not google_publish_disabled;
  end if;
end
$$;

-- 9 · criação do grupo
create or replace function public.fn_calendar_meeting_group_create(
  p_org uuid, p_actor uuid, p_primary uuid, p_extra_contacts uuid[], p_users uuid[])
returns jsonb language plpgsql security definer set search_path=public, pg_temp as $$
declare
  prim public.calendar_appointments;
  g uuid;
  c uuid;
  new_id uuid;
  ids uuid[] := array[]::uuid[];
  extras uuid[] := coalesce(p_extra_contacts, array[]::uuid[]);
  users uuid[] := coalesce(p_users, array[]::uuid[]);
begin
  if p_org is null or p_actor is null or p_primary is null then
    raise exception 'meeting_group_invalid' using errcode='22023';
  end if;
  if cardinality(extras) > 20 or cardinality(users) > 20 or cardinality(extras) + cardinality(users) = 0 then
    raise exception 'meeting_group_invalid' using errcode='22023';
  end if;
  if not exists(select 1 from public.user_organizations
      where organization_id=p_org and user_id=p_actor and revoked_at is null
        and role in ('agent','manager','admin')) then
    raise exception 'meeting_group_invalid' using errcode='22023';
  end if;

  select * into prim from public.calendar_appointments
   where organization_id=p_org and id=p_primary for update;
  if not found or prim.meeting_group_id is not null or prim.service_occurrence_id is not null
     or prim.service_block or prim.status not in ('pending','confirmed') then
    raise exception 'meeting_group_invalid' using errcode='22023';
  end if;

  -- contatos: sem nulo, sem repetição, sem o principal, todos da org e não anonimizados
  if exists(select 1 from unnest(extras) x where x is null)
     or (select count(distinct x) from unnest(extras) x) <> cardinality(extras)
     or (prim.contact_id is not null and prim.contact_id = any(extras))
     or (select count(*) from public.contacts ct
          where ct.organization_id=p_org and ct.id = any(extras) and not ct.is_anonymized) <> cardinality(extras) then
    raise exception 'meeting_group_invalid' using errcode='22023';
  end if;

  -- usuários: sem nulo, sem repetição, membros ativos da org
  if exists(select 1 from unnest(users) x where x is null)
     or (select count(distinct x) from unnest(users) x) <> cardinality(users)
     or (select count(*) from public.user_organizations uo
          where uo.organization_id=p_org and uo.user_id = any(users) and uo.revoked_at is null) <> cardinality(users) then
    raise exception 'meeting_group_invalid' using errcode='22023';
  end if;

  insert into public.calendar_meeting_groups(organization_id, primary_appointment_id, created_by_user_id)
  values (p_org, p_primary, p_actor) returning id into g;

  update public.calendar_appointments set meeting_group_id=g where organization_id=p_org and id=p_primary;
  ids := ids || p_primary;

  foreach c in array extras loop
    insert into public.calendar_appointments(
      organization_id, event_type_id, title, description, starts_at, ends_at, time_zone, status,
      owner_user_id, contact_id, location_kind, location_details, notes,
      created_by_kind, created_by_user_id, source, meeting_group_id, google_publish_disabled)
    values (
      p_org, prim.event_type_id, prim.title, prim.description, prim.starts_at, prim.ends_at, prim.time_zone, prim.status,
      prim.owner_user_id, c, prim.location_kind, prim.location_details, prim.notes,
      'user', p_actor, prim.source, g, true)
    returning id into new_id;
    ids := ids || new_id;
  end loop;

  insert into public.calendar_meeting_group_users(organization_id, group_id, user_id)
  select p_org, g, u from unnest(users) u;

  return jsonb_build_object('group_id', g, 'appointment_ids', to_jsonb(ids));
end;
$$;
revoke execute on function public.fn_calendar_meeting_group_create(uuid,uuid,uuid,uuid[],uuid[]) from public, anon, authenticated;
grant execute on function public.fn_calendar_meeting_group_create(uuid,uuid,uuid,uuid[],uuid[]) to service_role;

comment on column public.calendar_appointments.needs_google_push is
  'Derivada: a linha ainda não foi ao Google, ou mudou depois da última ida — e nunca para linha extra de reunião em grupo (`google_publish_disabled`). Existe porque o PostgREST não compara coluna com coluna — o filtro do worker de push é `.eq("needs_google_push", true)`.';

-- 10 · Meet do grupo: a linha extra NÃO pede reunião própria (o worker do
-- Google nunca a vê); ela HERDA a da principal. Roda depois de
-- `trg_zz_meet_stamp` (ordem alfabética dos BEFORE) e desfaz o `pending` que
-- ele carimbaria. Estado da principal pending/not_requested → extra
-- `not_requested`; ready/failed/cancelled → copiado, com o link.
create or replace function public.fn_meeting_group_meet_inherit()
returns trigger language plpgsql security definer set search_path=public, pg_temp as $$
declare p public.calendar_appointments;
begin
  if new.meeting_group_id is null or not new.google_publish_disabled
     or new.status='cancelled' or new.location_kind<>'google_meet' then
    return new;
  end if;
  select a.* into p from public.calendar_meeting_groups g
    join public.calendar_appointments a on a.organization_id=g.organization_id and a.id=g.primary_appointment_id
   where g.organization_id=new.organization_id and g.id=new.meeting_group_id;
  if not found or p.location_kind<>'google_meet' or p.meeting_state in ('pending','not_requested') then
    new.meeting_state:='not_requested';
    new.meeting_url:=null;
    new.meeting_ready_at:=null;
  else
    new.meeting_state:=p.meeting_state;
    new.meeting_url:=p.meeting_url;
    new.meeting_ready_at:=p.meeting_ready_at;
  end if;
  new.meeting_request_id:=null;
  new.meeting_next_attempt_at:=null;
  new.meeting_requested_at:=null;
  new.meeting_attempts:=0;
  new.meeting_last_error:=null;
  return new;
end;$$;
revoke all on function public.fn_meeting_group_meet_inherit() from public, anon, authenticated;
drop trigger if exists trg_zzz_meeting_group_meet_inherit on public.calendar_appointments;
create trigger trg_zzz_meeting_group_meet_inherit before insert or update on public.calendar_appointments
  for each row execute function public.fn_meeting_group_meet_inherit();

-- Quando o Meet da principal muda, as extras são tocadas e o gatilho acima
-- recopia. Sem HTTP: só UPDATE. A extra não dispara de volta (não é principal).
create or replace function public.fn_meeting_group_meet_propagate()
returns trigger language plpgsql security definer set search_path=public, pg_temp as $$
begin
  if new.meeting_group_id is null or new.google_publish_disabled then return new; end if;
  if row(new.meeting_state,new.meeting_url,new.location_kind) is not distinct from row(old.meeting_state,old.meeting_url,old.location_kind) then
    return new;
  end if;
  update public.calendar_appointments e set meeting_url=new.meeting_url
   where e.organization_id=new.organization_id and e.meeting_group_id=new.meeting_group_id
     and e.google_publish_disabled and e.id<>new.id;
  return new;
end;$$;
revoke all on function public.fn_meeting_group_meet_propagate() from public, anon, authenticated;
drop trigger if exists trg_meeting_group_meet_propagate on public.calendar_appointments;
create trigger trg_meeting_group_meet_propagate after update on public.calendar_appointments
  for each row execute function public.fn_meeting_group_meet_propagate();

-- 11 · apagar a principal apaga as extras do grupo (senão sobrariam linhas
-- soltas, fora do Google e fora da guarda de exclusividade).
create or replace function public.fn_meeting_group_delete_extras()
returns trigger language plpgsql security definer set search_path=public, pg_temp as $$
begin
  if old.meeting_group_id is not null and not old.google_publish_disabled then
    delete from public.calendar_appointments e
     where e.organization_id=old.organization_id and e.meeting_group_id=old.meeting_group_id
       and e.google_publish_disabled and e.id<>old.id;
  end if;
  return old;
end;$$;
revoke all on function public.fn_meeting_group_delete_extras() from public, anon, authenticated;
drop trigger if exists trg_meeting_group_delete_extras on public.calendar_appointments;
create trigger trg_meeting_group_delete_extras before delete on public.calendar_appointments
  for each row execute function public.fn_meeting_group_delete_extras();

notify pgrst, 'reload schema';
-- ---- fim reunião em grupo (migration 9120) ----
