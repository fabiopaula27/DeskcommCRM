-- 9118: fn_calendar_service_person_available validava o fuso em pg_timezone_names,
-- view que lê todos os arquivos de fuso do disco (dezenas de ms) — chamada por
-- profissional por horário, a prévia do mês estourava o statement_timeout.
-- Agora o fuso inválido cai no 'exception when data_exception' (22023) que já existia.
create or replace function public.fn_calendar_service_person_available(p_org uuid,p_owner uuid,p_start timestamptz,p_end timestamptz,p_ignore uuid default null,p_type uuid default null)
returns boolean language plpgsql stable security definer set search_path=public as $$
declare schedule jsonb;zone text; local_start timestamp;local_end timestamp;day_date date;start_min integer;end_min integer;windows int4multirange;
begin
  if not exists(select 1 from public.user_organizations where organization_id=p_org and user_id=p_owner and revoked_at is null) then return false;end if;
  select a.schedule into schedule from public.attendant_availability a where a.organization_id=p_org and a.user_id=p_owner and a.is_available;
  if not found or jsonb_typeof(schedule->'windows')<>'array' then return false;end if;
  zone:=coalesce(nullif(schedule->>'timezone',''),'America/Sao_Paulo');
  perform now() at time zone zone; -- fuso inválido → 22023 → exception abaixo
  local_start:=p_start at time zone zone;local_end:=p_end at time zone zone;day_date:=local_start::date;
  if local_end::date<>day_date and local_end::time<>'00:00:00' then return false;end if;
  start_min:=extract(hour from local_start)::int*60+extract(minute from local_start)::int;
  end_min:=case when local_end::date<>day_date then 1440 else extract(hour from local_end)::int*60+extract(minute from local_end)::int end;
  if end_min<=start_min then return false;end if;
  select range_agg(r) into windows from (
    select int4range(split_part(w->>'start',':',1)::int*60+split_part(w->>'start',':',2)::int,
      split_part(w->>'end',':',1)::int*60+split_part(w->>'end',':',2)::int,'[)') r
      from jsonb_array_elements(schedule->'windows') w where (w->>'dow')::int=extract(dow from local_start)::int
    union all select int4range(start_minute,end_minute,'[)') from public.calendar_availability_exceptions
      where organization_id=p_org and user_id=p_owner and exception_date=day_date and not is_unavailable
  ) x;
  if not coalesce(windows @> int4range(start_min,end_min,'[)'),false) then return false;end if;
  if exists(select 1 from public.calendar_availability_exceptions where organization_id=p_org and user_id=p_owner and exception_date=day_date and is_unavailable
    and start_minute<end_min and end_minute>start_min) then return false;end if;
  if exists(select 1 from public.calendar_appointments where organization_id=p_org and owner_user_id=p_owner and id is distinct from p_ignore
    and status in ('pending','confirmed') and starts_at<p_end and ends_at>p_start
    and not (p_type is not null and event_type_id=p_type
      and starts_at-make_interval(mins=>(select buffer_before_minutes from public.calendar_event_types where organization_id=p_org and id=p_type))=p_start
      and ends_at+make_interval(mins=>(select buffer_after_minutes from public.calendar_event_types where organization_id=p_org and id=p_type))=p_end
      and service_occurrence_id is not null and service_booking_mode in ('collective_limited','collective_unlimited'))) then return false;end if;
  if exists(select 1 from public.calendar_service_blocks where organization_id=p_org and scope_kind='professional' and owner_user_id=p_owner and archived_at is null
    and starts_at<p_end and ends_at>p_start) then return false;end if;
  return true;
exception when invalid_text_representation or data_exception then return false;
end $$;
