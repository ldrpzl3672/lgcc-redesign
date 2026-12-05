create table lgcc_private.event_attendance (
  event_id uuid not null references public.club_events(id) on delete cascade,
  person_id uuid not null references public.people(id),
  checked_in_at timestamptz not null default statement_timestamp(),
  checked_in_by uuid not null references auth.users(id),
  primary key(event_id,person_id)
);
alter table lgcc_private.event_attendance enable row level security;
revoke all on lgcc_private.event_attendance from public,anon,authenticated;

create function lgcc_private.staff_event_roster(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  event public.club_events%rowtype;
  roster jsonb;
begin
  select * into event from public.club_events where id=p_event;
  if not found or (select auth.uid()) is null or not lgcc_private.can_edit_event(event.department_key,event.audience) then
    raise exception 'Event staff access is required.';
  end if;
  if event.team_based then
    select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'label',t.name,'status',t.status,'players',(
      select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',concat_ws(' ',p.first_name,p.last_name),'checked_in',a.checked_in_at)
          order by (p.id=t.captain_id) desc,p.last_name,p.first_name),'[]')
      from public.event_team_players r join public.people p on p.id=r.person_id
      left join lgcc_private.event_attendance a on a.event_id=t.event_id and a.person_id=p.id
      where r.team_id=t.id
    )) order by t.submitted_at nulls last,t.created_at),'[]') into roster
    from public.event_teams t where t.event_id=p_event;
  else
    select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'label',concat_ws(' ',p.first_name,p.last_name),'status',r.status,
      'players',jsonb_build_array(jsonb_build_object('id',p.id,'name',concat_ws(' ',p.first_name,p.last_name),'checked_in',a.checked_in_at)))
      order by r.created_at,r.id),'[]') into roster
    from public.event_registrations r join public.people p on p.id=r.person_id
    left join lgcc_private.event_attendance a on a.event_id=r.event_id and a.person_id=p.id
    where r.event_id=p_event;
  end if;
  return jsonb_build_object('name',event.name,'team_based',event.team_based,'status',event.status,'start_date',event.start_date,'entries',roster);
end;
$$;

create function lgcc_private.set_event_attendance(p_event uuid,p_person uuid,p_checked boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare event public.club_events%rowtype;
begin
  select * into event from public.club_events where id=p_event for update;
  if not found or (select auth.uid()) is null or not lgcc_private.can_edit_event(event.department_key,event.audience) then
    raise exception 'Event staff access is required.';
  end if;
  if p_checked is null or event.status in ('draft','cancelled','completed') then raise exception 'Check-in is unavailable.'; end if;
  if event.team_based then
    if not exists(select 1 from public.event_team_players r join public.event_teams t on t.id=r.team_id
      where r.event_id=p_event and r.person_id=p_person and t.status='registered') then
      raise exception 'Only registered players can check in.';
    end if;
  elsif not exists(select 1 from public.event_registrations where event_id=p_event and person_id=p_person and status='registered') then
    raise exception 'Only registered players can check in.';
  end if;
  if p_checked then
    insert into lgcc_private.event_attendance(event_id,person_id,checked_in_by)
    values(p_event,p_person,(select auth.uid())) on conflict(event_id,person_id) do nothing;
  else
    delete from lgcc_private.event_attendance where event_id=p_event and person_id=p_person;
  end if;
end;
$$;

create function lgcc_private.cancel_event_roster_entry(p_event uuid,p_entry uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  event public.club_events%rowtype;
  state text;
begin
  select * into event from public.club_events where id=p_event for update;
  if not found or (select auth.uid()) is null or not lgcc_private.can_edit_event(event.department_key,event.audience) then
    raise exception 'Event staff access is required.';
  end if;
  if event.start_date<=statement_timestamp() or event.status in ('cancelled','completed') then
    raise exception 'Roster cancellation is closed.';
  end if;
  if event.team_based then
    select status into state from public.event_teams where id=p_entry and event_id=p_event;
    if state is null then raise exception 'This team does not belong to the event.'; end if;
    if state='cancelled' then return; end if;
    update public.event_teams set status='cancelled' where id=p_entry and event_id=p_event;
    delete from public.event_team_players where team_id=p_entry and event_id=p_event;
    if state='registered' and event.waitlist_enabled and (event.capacity is null or
      (select count(*) from public.event_teams where event_id=p_event and status='registered')<event.capacity) then
      update public.event_teams set status='registered' where id=(
        select t.id from public.event_teams t where t.event_id=p_event and t.status='waitlisted'
        and (select count(*) from public.event_team_players r where r.team_id=t.id) between coalesce(event.team_min,2) and coalesce(event.team_max,5)
        and not exists(select 1 from public.event_team_players r join public.people p on p.id=r.person_id
          left join public.memberships m on m.id=p.membership_id where r.team_id=t.id
          and (not p.active or not p.account_eligible or p.account_status<>'active' or not coalesce(m.active,false)))
        order by t.submitted_at,t.id limit 1
      );
    end if;
  else
    select status into state from public.event_registrations where id=p_entry and event_id=p_event;
    if state is null then raise exception 'This entry does not belong to the event.'; end if;
    if state='cancelled' then return; end if;
    update public.event_registrations set status='cancelled',updated_at=statement_timestamp() where id=p_entry and event_id=p_event;
    if state='registered' and event.waitlist_enabled and (event.capacity is null or
      (select count(*) from public.event_registrations where event_id=p_event and status='registered')<event.capacity) then
      update public.event_registrations set status='registered',updated_at=statement_timestamp() where id=(
        select r.id from public.event_registrations r join public.people p on p.id=r.person_id
        join public.memberships m on m.id=p.membership_id where r.event_id=p_event and r.status='waitlisted'
          and p.active and p.account_eligible and p.account_status='active' and m.active
        order by r.created_at,r.id limit 1
      );
    end if;
  end if;
end;
$$;

create function public.staff_event_roster(p_event uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lgcc_private.staff_event_roster(p_event)
$$;
create function public.set_event_attendance(p_event uuid,p_person uuid,p_checked boolean)
returns void language sql security invoker set search_path = '' as $$
  select lgcc_private.set_event_attendance(p_event,p_person,p_checked)
$$;
create function public.cancel_event_roster_entry(p_event uuid,p_entry uuid)
returns void language sql security invoker set search_path = '' as $$
  select lgcc_private.cancel_event_roster_entry(p_event,p_entry)
$$;

revoke all on function public.staff_event_roster(uuid),lgcc_private.staff_event_roster(uuid),
 public.set_event_attendance(uuid,uuid,boolean),lgcc_private.set_event_attendance(uuid,uuid,boolean),
 public.cancel_event_roster_entry(uuid,uuid),lgcc_private.cancel_event_roster_entry(uuid,uuid) from public,anon;
grant execute on function public.staff_event_roster(uuid),lgcc_private.staff_event_roster(uuid),
 public.set_event_attendance(uuid,uuid,boolean),lgcc_private.set_event_attendance(uuid,uuid,boolean),
 public.cancel_event_roster_entry(uuid,uuid),lgcc_private.cancel_event_roster_entry(uuid,uuid) to authenticated;

create function lgcc_private.clear_cancelled_attendance() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name='event_teams' then
    delete from lgcc_private.event_attendance where event_id=new.event_id and person_id in (
      select person_id from public.event_team_players where team_id=new.id
    );
  else
    delete from lgcc_private.event_attendance where event_id=new.event_id and person_id=new.person_id;
  end if;
  return new;
end;
$$;
revoke all on function lgcc_private.clear_cancelled_attendance() from public,anon,authenticated;
create trigger clear_cancelled_individual_attendance after update of status on public.event_registrations
  for each row when (old.status is distinct from new.status and new.status='cancelled')
  execute function lgcc_private.clear_cancelled_attendance();
create trigger clear_cancelled_team_attendance after update of status on public.event_teams
  for each row when (old.status is distinct from new.status and new.status='cancelled')
  execute function lgcc_private.clear_cancelled_attendance();
