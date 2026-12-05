create table public.golf_playing_groups (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.people(id),
  played_on date not null,
  created_at timestamptz not null default statement_timestamp()
);
alter table public.golf_playing_groups enable row level security;
revoke all on public.golf_playing_groups from public,anon,authenticated;

create table lgcc_private.golf_group_codes (
  group_id uuid primary key references public.golf_playing_groups(id) on delete cascade,
  code text not null unique
);
alter table lgcc_private.golf_group_codes enable row level security;
revoke all on lgcc_private.golf_group_codes from public,anon,authenticated;

alter table public.golf_checkins
  add column playing_group_id uuid references public.golf_playing_groups(id),
  add column guest_name text,
  add column guest_request_id uuid references public.golf_guest_requests(id),
  alter column person_id drop not null,
  add constraint linked_checkin_identity check (
    (person_id is not null and guest_name is null and guest_request_id is null)
    or (person_id is null and guest_name is not null and guest_request_id is not null and playing_group_id is not null)
  );
create index golf_group_active_players on public.golf_checkins(playing_group_id) where ended_at is null;
create unique index golf_guest_once_per_active_request on public.golf_checkins(guest_request_id,lower(guest_name)) where ended_at is null and guest_name is not null;

alter policy checkin_add on public.golf_checkins with check (
  created_by=(select auth.uid()) and played_on=(now() at time zone 'America/Chicago')::date and ended_at is null
  and playing_group_id is null and person_id is not null
  and (
    lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'],'pro_shop')
    or (lgcc_private.is_member() and (cart_type='walking' or cart_id=id)
      and exists(select 1 from public.people p where p.id=person_id and p.user_id=(select auth.uid()) and p.active and p.account_status='active')
      and exists(select 1 from public.facility_status f where f.facility='course' and f.status in ('open','holes_closed') and cardinality(f.weather_delays)=0))
  )
);

create function lgcc_private.golf_playing_group(p_action text,p_value text,p_travel text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid;
  local_day date:=(now() at time zone 'America/Chicago')::date;
  group_row public.golf_playing_groups%rowtype;
  active_round public.golf_checkins%rowtype;
  ride public.golf_checkins%rowtype;
  request public.golf_guest_requests%rowtype;
  new_id uuid:=gen_random_uuid();
  guests text[];
  size integer;
begin
  if (select auth.uid()) is null or not lgcc_private.is_member() then raise exception 'An active membership is required.'; end if;
  select p.id into strict member_id from public.people p
  where p.user_id=(select auth.uid()) and p.active and p.account_eligible and p.account_status='active'
  for update;
  select * into active_round from public.golf_checkins where person_id=member_id and played_on=local_day and ended_at is null;
  if active_round.playing_group_id is not null then
    select * into group_row from public.golf_playing_groups where id=active_round.playing_group_id for update;
  end if;

  if p_action in ('start','join','guests') and not exists(
    select 1 from public.facility_status where facility='course' and status in ('open','holes_closed') and cardinality(weather_delays)=0
  ) then raise exception 'The course is closed or delayed.'; end if;

  case p_action
    when 'read' then null;
    when 'start' then
      if active_round.id is null then raise exception 'Sign in to play before starting a group.'; end if;
      if group_row.id is null then
        insert into public.golf_playing_groups(host_id,played_on) values(member_id,local_day) returning * into group_row;
        insert into lgcc_private.golf_group_codes(group_id,code)
          values(group_row.id,upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)));
        update public.golf_checkins set playing_group_id=group_row.id where id=active_round.id and ended_at is null;
        if not found then raise exception 'Your active round changed. Refresh and try again.'; end if;
      end if;
    when 'join' then
      if active_round.id is not null then raise exception 'Finish your current check-in before joining another group.'; end if;
      select g.* into group_row from public.golf_playing_groups g join lgcc_private.golf_group_codes c on c.group_id=g.id
        where c.code=upper(btrim(p_value)) and g.played_on=local_day for update of g;
      if not found then raise exception 'No active group matches that code.'; end if;
      select count(*) into size from public.golf_checkins where playing_group_id=group_row.id and ended_at is null;
      if size=0 then raise exception 'This group has finished playing.'; end if;
      if size>=5 then raise exception 'This group is full.'; end if;
      if p_travel='share' then
        select * into ride from public.golf_checkins where playing_group_id=group_row.id and ended_at is null and cart_id is not null
          and (select count(*) from public.golf_checkins seats where seats.cart_id=golf_checkins.cart_id and seats.ended_at is null)<2
          order by (person_id=group_row.host_id) desc nulls last,created_at,id limit 1;
        if not found then raise exception 'There is no open seat in a cart in this group.'; end if;
        insert into public.golf_checkins(id,person_id,cart_type,cart_id,playing_group_id)
          values(new_id,member_id,ride.cart_type,ride.cart_id,group_row.id);
      elsif p_travel in ('walking','club_cart','personal_cart') then
        insert into public.golf_checkins(id,person_id,cart_type,cart_id,playing_group_id)
          values(new_id,member_id,p_travel,case when p_travel<>'walking' then new_id end,group_row.id);
      else raise exception 'Choose how you will travel.';
      end if;
    when 'guests' then
      if group_row.id is null or group_row.host_id<>member_id then raise exception 'Only the active group host can check in guests.'; end if;
      select * into request from public.golf_guest_requests
        where id=p_value::uuid and play_date=local_day and status='approved' and host_id=member_id for update;
      if not found then raise exception 'Select an approved guest request for today.'; end if;
      guests:=coalesce(request.group_guest_names,request.guest_names);
      if exists(select 1 from public.golf_checkins where guest_request_id=request.id and ended_at is null and playing_group_id<>group_row.id) then
        raise exception 'These guests are already checked in with another group.';
      end if;
      select count(*) into size from public.golf_checkins where playing_group_id=group_row.id and ended_at is null;
      if size+(select count(*) from unnest(guests) name
        where not exists(select 1 from public.golf_checkins c where c.guest_request_id=request.id and c.ended_at is null and lower(c.guest_name)=lower(name)))>5 then
        raise exception 'This group is limited to five players.';
      end if;
      if p_travel='share' then
        select * into ride from public.golf_checkins where playing_group_id=group_row.id and ended_at is null and person_id=member_id and cart_id is not null;
        if not found then raise exception 'The host needs an assigned cart for guests to share it.'; end if;
        if (select count(*) from public.golf_checkins c where c.cart_id=ride.cart_id and c.ended_at is null)
          +(select count(*) from unnest(guests) name where not exists(
            select 1 from public.golf_checkins c where c.guest_request_id=request.id and c.ended_at is null and lower(c.guest_name)=lower(name)
          ))>2 then raise exception 'The host cart does not have enough open seats.'; end if;
      elsif p_travel is distinct from 'walking' then raise exception 'Choose walking or share the host’s cart.';
      end if;
      insert into public.golf_checkins(guest_name,guest_request_id,playing_group_id,cart_type,cart_id)
        select name,request.id,group_row.id,coalesce(ride.cart_type,'walking'),ride.cart_id from unnest(guests) name
        where not exists(select 1 from public.golf_checkins c where c.guest_request_id=request.id and c.ended_at is null and lower(c.guest_name)=lower(name))
        on conflict do nothing;
    else raise exception 'Invalid golf group action.';
  end case;

  if group_row.id is null then return null; end if;
  return jsonb_build_object(
    'id',group_row.id,'host',group_row.host_id=member_id,
    'code',(select c.code from lgcc_private.golf_group_codes c where c.group_id=group_row.id),
    'players',(select coalesce(jsonb_agg(jsonb_build_object('name',coalesce(r.guest_name,concat_ws(' ',p.first_name,p.last_name)),
      'travel',r.cart_type,'guest',r.guest_name is not null) order by r.created_at,r.id),'[]')
      from public.golf_checkins r left join public.people p on p.id=r.person_id
      where r.playing_group_id=group_row.id and r.ended_at is null)
  );
end;
$$;

create function public.golf_playing_group(p_action text,p_value text default null,p_travel text default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select lgcc_private.golf_playing_group(p_action,p_value,p_travel)
$$;

revoke all on function public.golf_playing_group(text,text,text),lgcc_private.golf_playing_group(text,text,text) from public,anon;
grant execute on function public.golf_playing_group(text,text,text),lgcc_private.golf_playing_group(text,text,text) to authenticated;
