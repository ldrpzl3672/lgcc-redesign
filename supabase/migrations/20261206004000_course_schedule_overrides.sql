create table lgcc_private.course_control (
  singleton boolean primary key default true check (singleton),
  manual_closed boolean not null default false,
  saved_holes integer[] not null default '{}' check (saved_holes <@ array[1,2,3,4,5,6,7,8,9])
);
alter table lgcc_private.course_control enable row level security;
revoke all on lgcc_private.course_control from public,anon,authenticated;

insert into lgcc_private.course_control(singleton,manual_closed,saved_holes)
select true,f.status='closed' and exists (
  select 1 from lgcc_private.facility_status_audit a where a.facility='course' and a.actor is not null
    and a.new_value->>'status'='closed' and (a.new_value->>'updated_at')::timestamptz=f.updated_at
),f.closed_holes
from public.facility_status f where f.facility='course';

create or replace function lgcc_private.set_facility_status(p_facility text,p_status text,p_detail text,p_holes integer[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  oldrow public.facility_status%rowtype;
  newrow public.facility_status%rowtype;
  holes integer[];
  resulting_status text:=p_status;
begin
  select * into oldrow from public.facility_status where facility=p_facility for update;
  if not found or not lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'],oldrow.department_key) then
    raise exception 'Not authorized' using errcode='42501';
  end if;
  holes:=array(select distinct h from unnest(coalesce(p_holes,'{}'::integer[])) h order by h);
  if p_facility='course' then
    if p_status='closed' then
      update lgcc_private.course_control set manual_closed=true,
        saved_holes=case when oldrow.status='holes_closed' then oldrow.closed_holes else saved_holes end where singleton;
      holes:='{}';
    elsif p_status in ('open','holes_closed') then
      if p_status='open' and oldrow.status='closed' then
        select saved_holes into holes from lgcc_private.course_control where singleton;
        if cardinality(holes)>0 then resulting_status:='holes_closed'; end if;
      end if;
      update lgcc_private.course_control set manual_closed=false,saved_holes=holes where singleton;
    end if;
  end if;
  update public.facility_status set status=resulting_status,detail=left(coalesce(p_detail,''),250),
    closed_holes=holes,updated_at=now() where facility=p_facility returning * into newrow;
  insert into lgcc_private.facility_status_audit(facility,old_value,new_value,actor)
    values(p_facility,to_jsonb(oldrow),to_jsonb(newrow),auth.uid());
end;
$$;

create or replace function lgcc_private.weather_control(p_delay text,p_enabled boolean,p_clear_status text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  oldrow public.facility_status%rowtype;
  newrow public.facility_status%rowtype;
  delays text[];
  saved integer[];
begin
  if not lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'],'pro_shop') then
    raise exception 'Not authorized' using errcode='42501';
  end if;
  if p_delay is null or p_delay not in ('frost','fog','lightning') or p_enabled is null then raise exception 'Invalid delay'; end if;
  select * into oldrow from public.facility_status where facility='course' for update;
  delays:=array_remove(oldrow.weather_delays,p_delay);
  if p_enabled then delays:=array_append(delays,p_delay); end if;
  if not p_enabled and cardinality(delays)=0 and p_delay=any(oldrow.weather_delays) then
    if p_clear_status is null or p_clear_status not in ('open','closed') then raise exception 'Choose open or closed'; end if;
    update lgcc_private.course_control set manual_closed=(p_clear_status='closed'),
      saved_holes=case when oldrow.status='holes_closed' then oldrow.closed_holes else saved_holes end
      where singleton returning saved_holes into saved;
    update public.facility_status set weather_delays=delays,
      status=case when p_clear_status='open' and cardinality(saved)>0 then 'holes_closed' else p_clear_status end,
      closed_holes=case when p_clear_status='open' then saved else '{}'::integer[] end,
      updated_at=now() where facility='course' returning * into newrow;
  else
    update public.facility_status set weather_delays=delays,updated_at=now() where facility='course' returning * into newrow;
  end if;
  insert into lgcc_private.facility_status_audit(facility,old_value,new_value,actor)
    values('course',to_jsonb(oldrow),to_jsonb(newrow),auth.uid());
end;
$$;

create index golf_checkins_active_days on public.golf_checkins(played_on) where ended_at is null;

create function lgcc_private.run_course_schedule_at(p_time timestamptz)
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

  if cardinality(oldrow.weather_delays)>0 then return; end if;
  insert into lgcc_private.course_schedule_runs values(local_day,schedule_action) on conflict do nothing;
  if not found then return; end if;

  if schedule_action='open' and not control.manual_closed and oldrow.status in ('closed','unknown') then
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

revoke all on function lgcc_private.run_course_schedule_at(timestamptz) from public,anon,authenticated;
create or replace function lgcc_private.run_course_schedule() returns void
language sql security definer set search_path = '' as $$
  select lgcc_private.run_course_schedule_at(now())
$$;
