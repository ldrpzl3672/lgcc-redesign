create or replace function lgcc_private.run_course_schedule_at(p_time timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  local_time timestamp:=p_time at time zone 'America/Chicago';
  local_day date:=local_time::date;
  opening time:=case when extract(dow from local_day)=1 then time '14:00' else time '07:30' end;
  closing timestamptz:=lgcc_private.course_sunset(local_day)+interval '30 minutes';
  oldrow public.facility_status%rowtype;
  control lgcc_private.course_control%rowtype;
  schedule_action text;
begin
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
$$;
