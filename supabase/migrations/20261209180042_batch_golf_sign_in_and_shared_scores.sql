create function public.find_golf_players(p_search text)
returns table(id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select p.id, concat_ws(' ',p.first_name,p.last_name)
  from public.people p join public.memberships m on m.id=p.membership_id and m.active
  where (lgcc_private.is_member() or lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'],'pro_shop'))
    and length(btrim(p_search)) between 2 and 80 and p.active and p.account_eligible and p.account_status <> 'disabled' and p.account_status <> 'locked'
    and strpos(lower(concat_ws(' ',p.first_name,p.last_name)),lower(btrim(p_search)))>0
    and not exists(select 1 from public.golf_checkins c where c.person_id=p.id and c.ended_at is null and c.played_on=(now() at time zone 'America/Chicago')::date)
  order by p.last_name,p.first_name,p.id limit 8
$$;

create function public.finish_golf_group_sign_in(p_host uuid,p_players jsonb)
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
      select coalesce(group_guest_names,guest_names) into guest_names from public.golf_guest_requests
        where id=request_id and host_id=p_host and play_date=play_day and status='approved' for share;
      if not found or not (guest=any(guest_names)) then raise exception 'Select an approved guest for today.'; end if;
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
revoke all on function public.find_golf_players(text), public.finish_golf_group_sign_in(uuid,jsonb) from public,anon;
grant execute on function public.find_golf_players(text), public.finish_golf_group_sign_in(uuid,jsonb) to authenticated;

create table lgcc_private.shared_golf_scores (
  card_id uuid not null references public.member_golf_scorecards(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  player_index integer not null,
  primary key(card_id,person_id)
);
alter table lgcc_private.shared_golf_scores enable row level security;
revoke all on lgcc_private.shared_golf_scores from public,anon,authenticated;

alter table public.member_inbox drop constraint member_inbox_kind_check;
alter table public.member_inbox add constraint member_inbox_kind_check
  check (kind in ('pickup','guests','calendar','golf_score'));

create function public.start_group_golf_scorecard(p_group uuid,p_checkins uuid[],p_holes integer,p_card uuid)
returns public.member_golf_scorecards
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid;
  player record;
  selected jsonb:='[]';
  card public.member_golf_scorecards;
begin
  select g.host_id into owner_id from public.golf_playing_groups g join public.people p on p.id=g.host_id
  where g.id=p_group and p.user_id=auth.uid() and lgcc_private.is_member()
    and g.played_on=(now() at time zone 'America/Chicago')::date;
  if owner_id is null then raise exception 'Only the playing group host can start this scorecard.'; end if;
  if p_card is null or p_holes not in (9,18) or p_checkins is null or cardinality(p_checkins) not between 1 and 5
    or (select count(distinct id) from unnest(p_checkins) id)<>cardinality(p_checkins) then
    raise exception 'Select the players you are scoring.';
  end if;
  if exists(select 1 from unnest(p_checkins) x(id) where not exists(
     select 1 from public.golf_checkins c where c.id=x.id and c.playing_group_id=p_group
  )) then raise exception 'Choose players from your playing group.'; end if;

  for player in
    select c.person_id,p.user_id,coalesce(c.guest_name,concat_ws(' ',p.first_name,p.last_name)) name
    from unnest(p_checkins) with ordinality x(id,position)
    join public.golf_checkins c on c.id=x.id left join public.people p on p.id=c.person_id
    order by x.position
  loop
    selected:=selected||jsonb_build_array(jsonb_build_object('name',left(player.name,80),'strokes',array_fill(null::integer,array[p_holes])));
  end loop;
  insert into public.member_golf_scorecards(id,person_id,holes,players) values(p_card,owner_id,p_holes,selected)
    on conflict(id) do nothing returning * into card;
  if card.id is null then
    select * into strict card from public.member_golf_scorecards where id=p_card and person_id=owner_id;
    return card;
  end if;
  for player in
    select c.person_id,p.user_id,x.position from unnest(p_checkins) with ordinality x(id,position)
    join public.golf_checkins c on c.id=x.id join public.people p on p.id=c.person_id
    where c.person_id<>owner_id and p.user_id is not null
  loop
    insert into lgcc_private.shared_golf_scores(card_id,person_id,player_index) values(card.id,player.person_id,player.position-1);
    insert into public.member_inbox(person_id,kind,title,message,source_id)
      values(player.person_id,'golf_score','Your golf scorecard is ready to view','Your scorekeeper can update your scores during the round.',card.id);
  end loop;
  return card;
end;
$$;

create function public.read_shared_golf_score(p_card uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('holes',c.holes,'player',c.players->s.player_index,'submitted',c.submitted)
  from lgcc_private.shared_golf_scores s join public.people p on p.id=s.person_id join public.member_golf_scorecards c on c.id=s.card_id
  where s.card_id=p_card and p.user_id=auth.uid() and p.active and p.account_status='active' and lgcc_private.is_member();
$$;

create function lgcc_private.protect_shared_golf_score_players() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from lgcc_private.shared_golf_scores s where s.card_id=old.id) and
     (select array_agg(x->>'name') from jsonb_array_elements(new.players) x)
        is distinct from (select array_agg(x->>'name') from jsonb_array_elements(old.players) x) then
    raise exception 'The players on a shared scorecard cannot change.';
  end if;
  return new;
end;
$$;
create trigger protect_shared_golf_score_players before update on public.member_golf_scorecards
for each row execute function lgcc_private.protect_shared_golf_score_players();
revoke all on function public.start_group_golf_scorecard(uuid,uuid[],integer,uuid),public.read_shared_golf_score(uuid),lgcc_private.protect_shared_golf_score_players() from public,anon;
grant execute on function public.start_group_golf_scorecard(uuid,uuid[],integer,uuid),public.read_shared_golf_score(uuid) to authenticated;
