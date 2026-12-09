create or replace function public.finish_golf_group_sign_in(p_host uuid,p_players jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  staff boolean:=lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'],'pro_shop');
  play_day date:=(now() at time zone 'America/Chicago')::date;
  group_id uuid;
  player jsonb;
  driver jsonb;
  player_id uuid;
  request_id uuid;
  guest text;
  travel text;
  guest_names text[];
  ride uuid;
  row_id uuid;
  roster jsonb:='[]';
  display_name text;
  idx integer:=0;
  driver_idx integer;
  row_ids uuid[];
begin
  if auth.uid() is null or (not staff and not lgcc_private.is_member()) then raise exception 'Golf sign-in requires an active membership or Pro Shop access.'; end if;
  if p_host is null or jsonb_typeof(p_players) is distinct from 'array' or jsonb_array_length(p_players) not between 1 and 5 then
    raise exception 'Choose one to five players.';
  end if;
  if not staff and not exists(select 1 from public.people where id=p_host and user_id=auth.uid() and active and account_eligible and account_status='active') then
    raise exception 'Include yourself in the group.';
  end if;
  if not exists(select 1 from jsonb_array_elements(p_players) x where x->>'person_id'=p_host::text) then raise exception 'Include the group host.'; end if;
  if not staff then
    perform 1 from public.facility_status where facility='course' and status in ('open','holes_closed') and cardinality(weather_delays)=0 for share;
    if not found then raise exception 'The course is closed or delayed.'; end if;
  end if;
  select array_agg(gen_random_uuid()) into row_ids from generate_series(1,jsonb_array_length(p_players));
  insert into public.golf_playing_groups(host_id,played_on) values(p_host,play_day) returning id into group_id;
  for player in select value from jsonb_array_elements(p_players) loop
    idx:=idx+1;
    row_id:=row_ids[idx];
    player_id:=nullif(player->>'person_id','')::uuid;
    request_id:=nullif(player->>'request_id','')::uuid;
    guest:=nullif(btrim(player->>'guest_name'),'');
    if player_id is not null and request_id is null and guest is null then
      select concat_ws(' ',p.first_name,p.last_name) into display_name from public.people p join public.memberships m on m.id=p.membership_id and m.active
      where p.id=player_id and p.active and p.account_eligible and p.account_status not in ('disabled','locked');
      if not found then raise exception 'A selected member is not eligible.'; end if;
    elsif player_id is null and request_id is not null and guest is not null then
      select coalesce(r.group_guest_names,r.guest_names) into guest_names from public.golf_guest_requests r
        where r.id=request_id and r.host_id=p_host and r.play_date=play_day and r.status='approved' for share;
      if not found or not (guest=any(guest_names)) then raise exception 'Select an approved guest for today.'; end if;
      if jsonb_array_length(p_players)<3 then raise exception 'A group with guests needs at least three players.'; end if;
      display_name:=guest;
    else raise exception 'Select a valid member or approved guest.';
    end if;

    travel:=player->>'travel';
    ride:=null;
    if travel='share' then
      driver_idx:=(player->>'driver')::integer;
      if driver_idx is null or driver_idx not between 1 and cardinality(row_ids) or driver_idx=idx then raise exception 'Choose a cart driver.'; end if;
      driver:=p_players->(driver_idx-1);
      travel:=driver->>'travel';
      if travel is null or travel not in ('club_cart','personal_cart') then raise exception 'Choose a player with a cart.'; end if;
      if (select count(*) from jsonb_array_elements(p_players) x where x->>'travel'='share' and x->>'driver'=driver_idx::text)>1 then
        raise exception 'Each cart has room for one passenger.';
      end if;
      ride:=row_ids[driver_idx];
    elsif travel in ('club_cart','personal_cart') then ride:=row_id;
    elsif travel is distinct from 'walking' then raise exception 'Choose how each player is traveling.';
    end if;
    insert into public.golf_checkins(id,person_id,guest_name,guest_request_id,cart_type,cart_id,played_on,playing_group_id)
    values(row_id,player_id,guest,request_id,travel,ride,play_day,group_id);
    roster:=roster||jsonb_build_array(jsonb_build_object('id',row_id,'name',display_name));
  end loop;
  return jsonb_build_object('id',group_id,'players',roster);
exception when unique_violation then
  raise exception 'A selected player is already signed in. Check the group and try again.';
end;
$$;