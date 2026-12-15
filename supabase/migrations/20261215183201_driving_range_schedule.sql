create function lgcc_private.course_schedule_hours(p_day date)
returns table (opening time, closing timestamptz)
language sql stable set search_path to ''
as $$
  select case when extract(dow from p_day) = 1 then time '14:00' else time '07:30' end,
         lgcc_private.course_sunset(p_day) + interval '30 minutes'
$$;

revoke all on function lgcc_private.course_schedule_hours(date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION lgcc_private.run_course_schedule_at(p_time timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  local_time timestamp:=p_time at time zone 'America/Chicago';
  local_day date:=local_time::date;
  opening time;
  closing timestamptz;
  oldrow public.facility_status%rowtype;
  control lgcc_private.course_control%rowtype;
  schedule_action text;
begin
  select h.opening, h.closing into opening, closing
  from lgcc_private.course_schedule_hours(local_day) h;

  select * into oldrow from public.facility_status where facility='course' for update;
  if not found then return; end if;
  select * into control from lgcc_private.course_control where singleton for update;

  if p_time>=closing then
    update public.golf_checkins set ended_at=p_time where played_on<=local_day and ended_at is null;
    schedule_action:='close';
  else
    update public.golf_checkins set ended_at=p_time where played_on<local_day and ended_at is null;
    if local_time::time<opening then return; end if;
    schedule_action:='open';
  end if;

  if schedule_action='close' and cardinality(oldrow.weather_delays)>0 then return; end if;
  insert into lgcc_private.course_schedule_runs values(local_day,schedule_action) on conflict do nothing;
  if not found then return; end if;

  if schedule_action='open' then
    -- Consume the opening once per day, even during a weather delay.
    update lgcc_private.course_control set manual_closed=false where singleton and manual_closed;
    if cardinality(oldrow.weather_delays)>0 or oldrow.status not in ('closed','unknown') then return; end if;
    update public.facility_status set
      status=case when cardinality(control.saved_holes)>0 then 'holes_closed' else 'open' end,
      closed_holes=control.saved_holes,updated_at=p_time where facility='course';
  elsif schedule_action='close' and oldrow.status in ('open','holes_closed') then
    update lgcc_private.course_control set saved_holes=oldrow.closed_holes where singleton;
    update public.facility_status set status='closed',closed_holes='{}',updated_at=p_time where facility='course';
  else return;
  end if;
end;
$function$;

create function lgcc_private.guard_driving_range_monday()
returns trigger
language plpgsql set search_path to ''
as $$
begin
  if extract(dow from now() at time zone 'America/Chicago') = 1 then
    raise exception 'The driving range is closed on Mondays' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function lgcc_private.guard_driving_range_monday() from public, anon, authenticated;

create trigger guard_driving_range_monday
before insert or update of status on public.facility_status
for each row
when (new.facility = 'driving_range' and new.status = 'open')
execute function lgcc_private.guard_driving_range_monday();

create function lgcc_private.run_driving_range_schedule_at(p_time timestamptz)
returns void
language plpgsql security definer set search_path to ''
as $$
declare
  local_day date := (p_time at time zone 'America/Chicago')::date;
  opening timestamptz;
  closing timestamptz;
  transition_time timestamptz;
  target_status text;
begin
  if extract(dow from local_day) = 1 then
    update public.facility_status
    set status = 'closed', updated_at = p_time
    where facility = 'driving_range' and status <> 'closed';
    return;
  end if;

  select (local_day + h.opening) at time zone 'America/Chicago', h.closing
  into opening, closing
  from lgcc_private.course_schedule_hours(local_day) h;

  if p_time >= closing then
    transition_time := closing;
    target_status := 'closed';
  elsif p_time >= opening then
    transition_time := opening;
    target_status := 'open';
  else
    return;
  end if;

  -- Keep staff changes made after the current scheduled transition.
  update public.facility_status
  set status = target_status, updated_at = p_time
  where facility = 'driving_range'
    and status <> target_status
    and updated_at < transition_time;
end;
$$;

revoke all on function lgcc_private.run_driving_range_schedule_at(timestamptz) from public, anon, authenticated;

select cron.schedule(
  'lgcc-driving-range-schedule',
  '* * * * *',
  'select lgcc_private.run_driving_range_schedule_at(now())'
);

select lgcc_private.run_driving_range_schedule_at(now());
