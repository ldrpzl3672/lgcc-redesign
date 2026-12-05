create index event_registration_queue_idx on public.event_registrations (event_id,status,created_at,id);

create function lgcc_private.change_club_registration(p_event uuid, p_cancel boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  attendee uuid;
  event public.club_events%rowtype;
  prior_status text;
  new_status text;
  changed_at timestamptz := statement_timestamp();
begin
  if (select auth.uid()) is null or not lgcc_private.is_member() then
    raise exception 'An active membership is required.';
  end if;
  select p.id into strict attendee from public.people p join public.memberships m on m.id=p.membership_id
  where p.user_id=(select auth.uid()) and p.active and p.account_eligible and p.account_status='active' and m.active;

  select * into event from public.club_events
  where id=p_event and audience in ('members','public') and status not in ('draft','cancelled')
  for update;
  if not found or event.team_based or not event.registration_required then
    raise exception 'Individual registration is unavailable for this event.';
  end if;

  select status into prior_status from public.event_registrations where event_id=p_event and person_id=attendee;

  if p_cancel then
    if prior_status is null or prior_status='cancelled' then return 'cancelled'; end if;
    if not event.allow_cancellation or event.start_date <= changed_at or event.status='completed' then
      raise exception 'Registration cancellation is closed.';
    end if;

    update public.event_registrations set status='cancelled',updated_at=changed_at
    where event_id=p_event and person_id=attendee;

    if prior_status='registered' and event.waitlist_enabled and
      (event.capacity is null or (select count(*) from public.event_registrations where event_id=p_event and status='registered') < event.capacity) then
      update public.event_registrations set status='registered',updated_at=changed_at
      where id=(
        select r.id from public.event_registrations r
        join public.people p on p.id=r.person_id join public.memberships m on m.id=p.membership_id
        where r.event_id=p_event and r.status='waitlisted' and p.active and p.account_eligible and p.account_status='active' and m.active
        order by r.created_at,r.id limit 1
      );
    end if;
    return 'cancelled';
  end if;

  if prior_status in ('registered','waitlisted') then return prior_status; end if;
  if event.status not in ('scheduled','open') or changed_at >= event.start_date
    or (event.registration_open_date is not null and changed_at < event.registration_open_date)
    or (event.registration_close_date is not null and changed_at >= event.registration_close_date) then
    raise exception 'Registration is closed.';
  end if;

  new_status := 'registered';
  if event.capacity is not null and
    (select count(*) from public.event_registrations where event_id=p_event and status='registered') >= event.capacity then
    if not event.waitlist_enabled then raise exception 'This event is full.'; end if;
    new_status := 'waitlisted';
  end if;

  insert into public.event_registrations (event_id,person_id,status,created_at,updated_at)
  values (p_event,attendee,new_status,changed_at,changed_at)
  on conflict (event_id,person_id) do update set status=excluded.status,created_at=excluded.created_at,updated_at=excluded.updated_at;
  return new_status;
end;
$$;

create function public.change_club_registration(p_event uuid,p_cancel boolean)
returns text language sql security invoker set search_path = '' as $$
  select lgcc_private.change_club_registration(p_event,p_cancel)
$$;

create function lgcc_private.club_event_roster(p_event uuid)
returns table (player_name text,registration_status text,joined_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select concat_ws(' ',p.first_name,p.last_name),r.status,r.created_at
  from public.event_registrations r
  join public.people p on p.id=r.person_id join public.club_events e on e.id=r.event_id
  where r.event_id=p_event and (select auth.uid()) is not null and lgcc_private.can_edit_event(e.department_key,e.audience)
  order by r.created_at,r.id
$$;

create function public.club_event_roster(p_event uuid)
returns table (player_name text,registration_status text,joined_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select * from lgcc_private.club_event_roster(p_event)
$$;

revoke all on function public.change_club_registration(uuid,boolean),lgcc_private.change_club_registration(uuid,boolean),
  public.club_event_roster(uuid),lgcc_private.club_event_roster(uuid) from public,anon;
grant execute on function public.change_club_registration(uuid,boolean),lgcc_private.change_club_registration(uuid,boolean),
  public.club_event_roster(uuid),lgcc_private.club_event_roster(uuid) to authenticated;
