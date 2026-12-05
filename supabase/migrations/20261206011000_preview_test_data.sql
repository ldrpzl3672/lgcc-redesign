create table lgcc_private.preview_fixture_sets (
  singleton boolean primary key default true check (singleton),
  batch_id uuid not null unique default gen_random_uuid(),
  event_id uuid not null,
  team_event_id uuid not null,
  menu_id uuid not null,
  membership_id uuid not null,
  person_ids uuid[] not null,
  golf_group_id uuid,
  created_at timestamptz not null default statement_timestamp()
);
alter table lgcc_private.preview_fixture_sets enable row level security;
revoke all on lgcc_private.preview_fixture_sets from public,anon,authenticated;

alter table public.member_inbox add column source_id uuid;
alter table public.restaurant_pickup_orders add column preview_fixture_id uuid;

create function lgcc_private.tag_preview_pickup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare fixture_item uuid;
        batch_id uuid;
        test_lines integer;
        matched integer;
begin
  select menu_id into fixture_item from lgcc_private.preview_fixture_sets where singleton;
  select count(*) into test_lines from jsonb_array_elements(new.items) item where item->>'id'=fixture_item::text;
  if test_lines>0 then
    select f.batch_id into batch_id from lgcc_private.preview_fixture_sets f where f.singleton and f.menu_id=fixture_item for share;
    if not found then raise exception 'The preview menu was cleared. Refresh the menu.'; end if;
    if jsonb_array_length(new.items)<>test_lines then raise exception 'Place test items in a separate order.'; end if;
    new.preview_fixture_id:=batch_id;
  end if;
  perform 1 from public.restaurant_menu m join jsonb_array_elements(new.items) item on m.id::text=item->>'id' for key share of m;
  get diagnostics matched=row_count;
  if matched<>jsonb_array_length(new.items) then raise exception 'The menu changed. Refresh the menu and review your cart.'; end if;
  return new;
end;
$$;
revoke all on function lgcc_private.tag_preview_pickup() from public,anon,authenticated;
create trigger tag_preview_pickup before insert on public.restaurant_pickup_orders
for each row execute function lgcc_private.tag_preview_pickup();

create or replace function lgcc_private.notify_member_workflow() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  recipient uuid;
  category text;
  heading text;
  body text;
  source uuid;
begin
  if tg_table_name='restaurant_pickup_orders' then
    if new.status is not distinct from old.status or new.status not in ('ready','cancelled') then return new; end if;
    category:='pickup';
    recipient:=new.person_id;
    source:=new.id;
    heading:=case new.status when 'ready' then 'Your order is ready for pickup' else 'Pickup order cancelled' end;
    body:='View your order in Dining.';
  elsif tg_table_name='golf_guest_requests' then
    category:='guests';
    recipient:=new.host_id;
    source:=new.id;
    if new.change_state in ('approved','declined') and new.change_state is distinct from old.change_state then
      heading:='Guest group change '||new.change_state;
      body:=coalesce(new.change_note,'View your request in Guests.');
    elsif old.status='pending' and new.status in ('approved','declined') then
      heading:='Guest request '||new.status;
      body:=coalesce(nullif(new.staff_note,''),'View your request in Guests.');
    else return new;
    end if;
  elsif tg_table_name='event_registrations' then
    if old.status<>'waitlisted' or new.status<>'registered' then return new; end if;
    category:='calendar';
    recipient:=new.person_id;
    source:=new.event_id;
    heading:='A spot opened on your waitlist';
    select e.name into body from public.club_events e where e.id=new.event_id;
  else return new;
  end if;
  insert into public.member_inbox(person_id,kind,title,message,source_id) values(recipient,category,heading,body,source);
  return new;
end;
$$;

create or replace function lgcc_private.notify_team_waitlist() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.member_inbox(person_id,kind,title,message,source_id)
  select r.person_id,'calendar','Your team moved off the waitlist',e.name,e.id
  from public.event_team_players r join public.club_events e on e.id=r.event_id where r.team_id=new.id;
  return new;
end;
$$;

create function lgcc_private.manage_preview_fixtures(p_action text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  fixture lgcc_private.preview_fixture_sets%rowtype;
  local_day date:=(now() at time zone 'America/Chicago')::date;
  event_at timestamptz:=((local_day+7)+time '10:00') at time zone 'America/Chicago';
  menu_category text;
  cart uuid:=gen_random_uuid();
begin
  if (select auth.uid()) is null or not lgcc_private.has_role(array['super_admin']) then
    raise exception 'Super administrator access is required.';
  end if;
  perform pg_advisory_xact_lock(340523,7291);
  select * into fixture from lgcc_private.preview_fixture_sets where singleton for update;
  if p_action like 'delete:%' then
    if fixture.batch_id is null or p_action is distinct from 'delete:'||fixture.batch_id::text then
      raise exception 'The test batch changed. Refresh and select the current batch before deleting.';
    end if;
  elsif p_action='delete' then
    raise exception 'Confirm the exact preview test batch.';
  end if;
  case split_part(p_action,':',1)
    when 'read' then null;
    when 'create' then
      if fixture.event_id is null then
        select name into menu_category from public.restaurant_categories order by name limit 1;
        if menu_category is null then raise exception 'Add a menu category before creating test data.'; end if;
        insert into public.restaurant_menu(name,category,description,price,available,published)
          values('TEST · Club sandwich',menu_category,'Preview test item. Do not prepare or bill.',8.25,true,true)
          returning id into fixture.menu_id;
        insert into public.club_events(name,department_key,start_date,status,audience,registration_required,capacity)
          values('TEST · Individual registration','pro_shop',event_at,'scheduled','members',true,1)
          returning id into fixture.event_id;
        insert into public.club_events(name,department_key,start_date,status,audience,registration_required,team_based,team_min,team_max,capacity)
          values('TEST · Captain registration','pro_shop',event_at+interval '1 day','scheduled','members',true,true,2,2,1)
          returning id into fixture.team_event_id;
        insert into public.memberships(membership_number,household_name)
          values('TEST-'||upper(substr(gen_random_uuid()::text,1,8)),'TEST · Preview golfers')
          returning id into fixture.membership_id;
        with inserted as (
          insert into public.people(first_name,last_name,membership_id,account_eligible)
            values('TEST','Cart Driver',fixture.membership_id,false),('TEST','Second Cart Driver',fixture.membership_id,false)
          returning id
        ) select array_agg(id) into fixture.person_ids from inserted;
        insert into lgcc_private.preview_fixture_sets(singleton,event_id,team_event_id,menu_id,membership_id,person_ids)
          values(true,fixture.event_id,fixture.team_event_id,fixture.menu_id,fixture.membership_id,fixture.person_ids)
          returning * into fixture;
      end if;
    when 'golf' then
      if fixture.event_id is null then raise exception 'Create the test records first.'; end if;
      if fixture.golf_group_id is not null then raise exception 'Clear the existing test batch before starting another test group.'; end if;
      if not exists(select 1 from public.facility_status where facility='course' and status in ('open','holes_closed') and cardinality(weather_delays)=0)
        then raise exception 'The course must be open to start a test group.'; end if;
      insert into public.golf_playing_groups(host_id,played_on) values(fixture.person_ids[1],local_day)
        returning id into fixture.golf_group_id;
      insert into lgcc_private.golf_group_codes(group_id,code)
        values(fixture.golf_group_id,upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)));
      insert into public.golf_checkins(person_id,cart_type,cart_id,playing_group_id)
        select person,'club_cart',case when ordinality=1 then cart else gen_random_uuid() end,fixture.golf_group_id
        from unnest(fixture.person_ids) with ordinality p(person,ordinality);
      update lgcc_private.preview_fixture_sets set golf_group_id=fixture.golf_group_id where singleton;
    when 'delete' then
      if fixture.event_id is null then return null; end if;
      perform 1 from public.club_events where id in (fixture.event_id,fixture.team_event_id) for update;
      perform 1 from public.golf_playing_groups where id=fixture.golf_group_id for update;
      perform 1 from public.restaurant_pickup_orders where preview_fixture_id=fixture.batch_id for update;
      delete from public.member_inbox where
        (kind='calendar' and source_id in (fixture.event_id,fixture.team_event_id))
        or (kind='pickup' and source_id in(select id from public.restaurant_pickup_orders where preview_fixture_id=fixture.batch_id));
      delete from public.restaurant_pickup_orders where preview_fixture_id=fixture.batch_id;
      delete from public.restaurant_menu where id=fixture.menu_id;
      delete from public.event_registrations where event_id in(fixture.event_id,fixture.team_event_id);
      delete from lgcc_private.club_team_invites where team_id in(select id from public.event_teams where event_id in(fixture.event_id,fixture.team_event_id));
      delete from public.event_team_players where event_id in(fixture.event_id,fixture.team_event_id);
      delete from public.event_teams where event_id in(fixture.event_id,fixture.team_event_id);
      delete from public.club_events where id in(fixture.event_id,fixture.team_event_id);
      delete from public.golf_checkins where playing_group_id=fixture.golf_group_id or person_id=any(fixture.person_ids);
      delete from public.golf_playing_groups where id=fixture.golf_group_id;
      delete from public.people where id=any(fixture.person_ids) and user_id is null;
      delete from public.memberships where id=fixture.membership_id;
      delete from lgcc_private.preview_fixture_sets where batch_id=fixture.batch_id;
      return null;
    else raise exception 'Invalid preview test data action.';
  end case;
  if fixture.event_id is null then return null; end if;
  return jsonb_build_object('batch_id',fixture.batch_id,'created_at',fixture.created_at,'event_id',fixture.event_id,'team_event_id',fixture.team_event_id,
    'golf_group_id',fixture.golf_group_id,'join_code',(select code from lgcc_private.golf_group_codes where group_id=fixture.golf_group_id));
end;
$$;

create function public.manage_preview_fixtures(p_action text)
returns jsonb language sql security invoker set search_path = '' as $$
  select lgcc_private.manage_preview_fixtures(p_action)
$$;

revoke all on function public.manage_preview_fixtures(text),lgcc_private.manage_preview_fixtures(text) from public,anon;
grant execute on function public.manage_preview_fixtures(text),lgcc_private.manage_preview_fixtures(text) to authenticated;
