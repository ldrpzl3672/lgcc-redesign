alter table public.event_teams add column submitted_at timestamptz;
create index event_team_capacity on public.event_teams(event_id,status,submitted_at);
create table lgcc_private.club_team_invites (
  team_id uuid primary key references public.event_teams(id),
  code text not null unique
);
alter table lgcc_private.club_team_invites enable row level security;
revoke all on lgcc_private.club_team_invites from public,anon,authenticated;

create function lgcc_private.club_team_registration(p_event uuid,p_action text,p_value text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  person uuid;
  event public.club_events%rowtype;
  team public.event_teams%rowtype;
  size integer;
  entered_at timestamptz:=statement_timestamp();
  team_closed boolean;
  new_status text;
begin
  if (select auth.uid()) is null or not lgcc_private.is_member() then raise exception 'An active membership is required.'; end if;
  select p.id into strict person from public.people p join public.memberships m on m.id=p.membership_id
    where p.user_id=(select auth.uid()) and p.active and p.account_eligible and p.account_status='active' and m.active;
  if p_action is distinct from 'read' then
    perform 1 from public.club_events where id=p_event for update;
  end if;
  select * into event from public.club_events where id=p_event and audience in ('members','public') and status not in ('draft','cancelled');
  if not found or not event.team_based or not event.registration_required then raise exception 'Team registration is unavailable for this event.'; end if;
  select e.* into team from public.event_teams e join public.event_team_players player on player.team_id=e.id
    where e.event_id=p_event and player.person_id=person and e.status<>'cancelled';
  team_closed:=event.status not in ('scheduled','open') or event.start_date<=entered_at
    or event.registration_open_date>entered_at or event.registration_close_date<=entered_at;
  if p_action in ('create','join','submit') and coalesce(team_closed,false) then raise exception 'Team registration is closed.'; end if;

  case p_action
    when 'read' then null;
    when 'create' then
      if team.id is not null then raise exception 'You already have a team in this event.'; end if;
      if p_value is null or length(btrim(p_value)) not between 1 and 100 then raise exception 'Enter a team name up to 100 characters.'; end if;
      insert into public.event_teams(event_id,captain_id,name) values(p_event,person,btrim(p_value)) returning * into team;
      insert into public.event_team_players(team_id,event_id,person_id) values(team.id,p_event,person);
      insert into lgcc_private.club_team_invites(team_id,code) values(team.id,upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)));
    when 'join' then
      if team.id is not null then raise exception 'You already have a team in this event.'; end if;
      select e.* into team from public.event_teams e join lgcc_private.club_team_invites i on i.team_id=e.id
        where e.event_id=p_event and e.status='pending' and i.code=upper(btrim(p_value));
      if not found then raise exception 'No open team matches that code.'; end if;
      if (select count(*) from public.event_team_players p where p.team_id=team.id)>=coalesce(event.team_max,5) then
        raise exception 'This team is full.';
      end if;
      insert into public.event_team_players(team_id,event_id,person_id) values(team.id,p_event,person);
    when 'submit' then
      if team.id is null or team.captain_id<>person then raise exception 'Only the captain can submit this team.'; end if;
      if team.status='pending' then
        select count(*) into size from public.event_team_players r join public.people p on p.id=r.person_id
          join public.memberships m on m.id=p.membership_id
          where r.team_id=team.id and p.active and p.account_eligible and p.account_status='active' and m.active;
        if size not between coalesce(event.team_min,2) and coalesce(event.team_max,5)
          or size<>(select count(*) from public.event_team_players r where r.team_id=team.id) then
          raise exception 'The team needs the required number of active members.';
        end if;
        new_status:='registered';
        if event.capacity is not null and (select count(*) from public.event_teams t where t.event_id=p_event and t.status='registered')>=event.capacity then
          if not event.waitlist_enabled then raise exception 'This event is full.'; end if;
          new_status:='waitlisted';
        end if;
        update public.event_teams set submitted_at=entered_at,status=new_status where id=team.id returning * into team;
      end if;
    when 'leave' then
      if team.id is null then return null; end if;
      if event.start_date<=entered_at or event.status='completed' then raise exception 'Team changes are closed.'; end if;
      if team.captain_id=person then
        if team.status<>'pending' and not event.allow_cancellation then raise exception 'Cancellation is closed.'; end if;
        update public.event_teams set status='cancelled' where id=team.id;
        delete from public.event_team_players where team_id=team.id;
        if team.status='registered' and event.waitlist_enabled
          and (event.capacity is null or (select count(*) from public.event_teams t where t.event_id=p_event and t.status='registered')<event.capacity) then
          update public.event_teams set status='registered' where id=(
            select t.id from public.event_teams t where t.event_id=p_event and t.status='waitlisted'
            and not exists(select 1 from public.event_team_players r join public.people p on p.id=r.person_id
              left join public.memberships m on m.id=p.membership_id where r.team_id=t.id
              and (not p.active or not p.account_eligible or p.account_status<>'active' or not coalesce(m.active,false)))
            order by t.submitted_at,t.id limit 1
          );
        end if;
      else
        if team.status<>'pending' then raise exception 'Contact the captain to change a submitted team.'; end if;
        delete from public.event_team_players where team_id=team.id and person_id=person;
      end if;
      return null;
    else raise exception 'Invalid team action.';
  end case;

  if team.id is null then return null; end if;
  return jsonb_build_object(
    'id',team.id,'name',team.name,'status',team.status,'captain',team.captain_id=person,
    'code',case when team.captain_id=person and team.status='pending' then
      (select i.code from lgcc_private.club_team_invites i where i.team_id=team.id) end,
    'players',(select jsonb_agg(concat_ws(' ',p.first_name,p.last_name) order by (p.id=team.captain_id) desc,p.last_name,p.first_name)
      from public.event_team_players r join public.people p on p.id=r.person_id where r.team_id=team.id)
  );
end;
$$;

create function public.club_team_registration(p_event uuid,p_action text,p_value text default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select lgcc_private.club_team_registration(p_event,p_action,p_value)
$$;

create function lgcc_private.club_team_roster(p_event uuid)
returns table(team_name text,team_status text,players text[])
language sql stable security definer set search_path = '' as $$
  select t.name,t.status,array(
    select concat_ws(' ',p.first_name,p.last_name) from public.event_team_players r join public.people p on p.id=r.person_id
    where r.team_id=t.id order by (p.id=t.captain_id) desc,p.last_name,p.first_name
  )
  from public.event_teams t join public.club_events e on e.id=t.event_id
  where t.event_id=p_event and (select auth.uid()) is not null and lgcc_private.can_edit_event(e.department_key,e.audience)
  order by t.created_at,t.id
$$;

create function public.club_team_roster(p_event uuid)
returns table(team_name text,team_status text,players text[])
language sql stable security invoker set search_path = '' as $$
  select * from lgcc_private.club_team_roster(p_event)
$$;

revoke all on function public.club_team_registration(uuid,text,text),lgcc_private.club_team_registration(uuid,text,text),
  public.club_team_roster(uuid),lgcc_private.club_team_roster(uuid) from public,anon;
grant execute on function public.club_team_registration(uuid,text,text),lgcc_private.club_team_registration(uuid,text,text),
  public.club_team_roster(uuid),lgcc_private.club_team_roster(uuid) to authenticated;

create function lgcc_private.notify_team_waitlist() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.member_inbox(person_id,kind,title,message)
  select r.person_id,'calendar','Your team moved off the waitlist',e.name
  from public.event_team_players r join public.club_events e on e.id=r.event_id where r.team_id=new.id;
  return new;
end;
$$;
revoke all on function lgcc_private.notify_team_waitlist() from public,anon,authenticated;
create trigger notify_team_waitlist after update of status on public.event_teams
  for each row when (old.status='waitlisted' and new.status='registered')
  execute function lgcc_private.notify_team_waitlist();

create function lgcc_private.prevent_active_registration_format_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.event_registrations where event_id=old.id and status<>'cancelled')
    or exists (select 1 from public.event_teams where event_id=old.id and status<>'cancelled') then
    raise exception 'The registration format cannot change while this event has active entries.';
  end if;
  return new;
end;
$$;
revoke all on function lgcc_private.prevent_active_registration_format_change() from public,anon,authenticated;
create trigger protect_registration_format before update of team_based on public.club_events
  for each row when (old.team_based is distinct from new.team_based)
  execute function lgcc_private.prevent_active_registration_format_change();
