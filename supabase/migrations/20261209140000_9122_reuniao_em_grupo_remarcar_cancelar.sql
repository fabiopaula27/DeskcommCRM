-- manifest: **Reunião em grupo — remarcar e cancelar o grupo inteiro.** Cria `fn_calendar_meeting_group_change` (security definer, EXECUTE para authenticated/service_role como `fn_appointment_change`), que aplica a mudança à linha pedida e o horário/cancelamento às demais linhas do grupo pelo mesmo `fn_appointment_change_core`, numa transação só; e `fn_meeting_group_meet_propagate` passa a recopiar `location_kind`/`location_details` da principal para as extras (pendência M7).

-- ---- reunião em grupo: remarcar/cancelar o grupo inteiro (migration 9122) ----

-- 1 · Remarcar/cancelar por QUALQUER linha do grupo, numa transação só. Cada
-- linha passa pelo MESMO núcleo da mudança individual
-- (`fn_appointment_change_core`): papel, MFA, suporte, "agenda do colega",
-- revisão, follow-ups e Central valem por linha, e a principal ganha a revisão
-- publicável pelo `fn_google_projection_stamp` de sempre. Se qualquer linha
-- recusa, nada fica gravado — o grupo não se parte.
--
-- `p_patch` vai à linha pedida (com a revisão que a tela viu); `p_group_patch`
-- às demais, com a revisão atual de cada uma, e só aceita horário e
-- cancelamento. Linha já cancelada é pulada.
--
-- EXECUTE fica com `authenticated` (além de `service_role`) como o de
-- `fn_appointment_change`: o núcleo decide pelo `auth.uid()` da sessão, e
-- chamar pelo service role apagaria exatamente essas checagens.
create or replace function public.fn_calendar_meeting_group_change(
  p_org uuid, p_id uuid, p_revision bigint, p_patch jsonb, p_group_patch jsonb)
returns jsonb language plpgsql security definer set search_path=public, pg_temp as $$
declare
  g uuid;
  r record;
  acted jsonb;
  res jsonb;
  others jsonb := '[]'::jsonb;
begin
  if p_org is null or p_id is null or p_patch is null or p_group_patch is null
     or p_group_patch = '{}'::jsonb
     or (p_group_patch - 'starts_at' - 'ends_at' - 'time_zone' - 'status' - 'cancellation_reason') <> '{}'::jsonb
     or (p_group_patch ? 'status' and p_group_patch->>'status' <> 'cancelled') then
    raise exception 'meeting_group_invalid' using errcode='22023';
  end if;
  select meeting_group_id into g from public.calendar_appointments where organization_id=p_org and id=p_id;
  if not found then raise exception 'appointment_not_found' using errcode='P0002'; end if;
  if g is null then raise exception 'meeting_group_invalid' using errcode='22023'; end if;

  acted := public.fn_appointment_change_core(p_org, p_id, p_revision, p_patch, false, null);

  for r in
    select a.id, a.revision, a.status from public.calendar_appointments a
     where a.organization_id=p_org and a.meeting_group_id=g and a.id<>p_id and a.status<>'cancelled'
     order by a.id
  loop
    res := public.fn_appointment_change_core(p_org, r.id, r.revision, p_group_patch, false, null);
    others := others || jsonb_build_array(jsonb_build_object('previous_status', r.status, 'row', res));
  end loop;

  return jsonb_build_object('row', acted, 'others', others);
end;
$$;
revoke execute on function public.fn_calendar_meeting_group_change(uuid,uuid,bigint,jsonb,jsonb) from public, anon;
grant execute on function public.fn_calendar_meeting_group_change(uuid,uuid,bigint,jsonb,jsonb) to authenticated, service_role;

-- 2 · Local da principal chega às extras (pendência M7 da 9120). Além do Meet,
-- `location_kind` e `location_details` são recopiados; o gatilho de herança
-- (`trg_zzz_meeting_group_meet_inherit`) segue decidindo o estado do Meet.
create or replace function public.fn_meeting_group_meet_propagate()
returns trigger language plpgsql security definer set search_path=public, pg_temp as $$
begin
  if new.meeting_group_id is null or new.google_publish_disabled then return new; end if;
  if row(new.meeting_state,new.meeting_url,new.location_kind,new.location_details)
     is not distinct from row(old.meeting_state,old.meeting_url,old.location_kind,old.location_details) then
    return new;
  end if;
  update public.calendar_appointments e
     set meeting_url=new.meeting_url, location_kind=new.location_kind, location_details=new.location_details
   where e.organization_id=new.organization_id and e.meeting_group_id=new.meeting_group_id
     and e.google_publish_disabled and e.id<>new.id;
  return new;
end;$$;
revoke all on function public.fn_meeting_group_meet_propagate() from public, anon, authenticated;

notify pgrst, 'reload schema';
-- ---- fim reunião em grupo: remarcar/cancelar (migration 9122) ----
