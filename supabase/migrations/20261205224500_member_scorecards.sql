create function lgcc_private.valid_member_scorecard(p_players jsonb, p_holes integer, p_finished boolean)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  player jsonb;
  stroke jsonb;
  entered boolean;
  pattern boolean[];
  first_pattern boolean[];
begin
  if p_holes not in (9,18) or jsonb_typeof(p_players) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_players) not between 1 and 5 then return false; end if;
  for player in select value from jsonb_array_elements(p_players) loop
    if jsonb_typeof(player->'name') is distinct from 'string'
      or length(btrim(player->>'name')) not between 1 and 80
      or jsonb_typeof(player->'strokes') is distinct from 'array' then return false; end if;
    if jsonb_array_length(player->'strokes') <> p_holes then return false; end if;
    pattern := '{}';
    for stroke in select value from jsonb_array_elements(player->'strokes') loop
      entered := stroke <> 'null'::jsonb;
      pattern := array_append(pattern, entered);
      if entered and (jsonb_typeof(stroke) <> 'number' or stroke::text !~ '^([1-9]|[12][0-9]|30)$') then return false; end if;
    end loop;
    if p_finished and (not (true = any(pattern)) or (first_pattern is not null and first_pattern <> pattern)) then return false; end if;
    first_pattern := pattern;
  end loop;
  return true;
end;
$$;
revoke execute on function lgcc_private.valid_member_scorecard(jsonb,integer,boolean) from public,anon;
grant execute on function lgcc_private.valid_member_scorecard(jsonb,integer,boolean) to authenticated;

create table public.member_golf_scorecards (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id),
  parent_id uuid references public.member_golf_scorecards(id),
  holes integer not null check (holes in (9,18)),
  current_hole integer not null default 1,
  players jsonb not null,
  submitted boolean not null default false,
  revision integer not null default 0,
  played_on date not null default (now() at time zone 'America/Chicago')::date,
  updated_at timestamptz not null default statement_timestamp(),
  check (current_hole between 1 and holes),
  check (lgcc_private.valid_member_scorecard(players,holes,submitted)),
  unique (parent_id)
);

create index member_golf_history_idx on public.member_golf_scorecards (person_id, played_on desc, updated_at desc);
alter table public.member_golf_scorecards enable row level security;
revoke all on public.member_golf_scorecards from public,anon,authenticated;
grant select on public.member_golf_scorecards to authenticated;
grant insert (id,person_id,parent_id,holes,players) on public.member_golf_scorecards to authenticated;
grant update (current_hole,players,submitted,revision) on public.member_golf_scorecards to authenticated;

create policy member_golf_read on public.member_golf_scorecards for select to authenticated
  using (lgcc_private.is_member() and exists (select 1 from public.people p where p.id=person_id and p.user_id=(select auth.uid())));

create policy member_golf_start on public.member_golf_scorecards for insert to authenticated
  with check (
    lgcc_private.is_member() and exists (select 1 from public.people p where p.id=person_id and p.user_id=(select auth.uid()))
    and (parent_id is null or exists (
      select 1 from public.member_golf_scorecards parent where parent.id=member_golf_scorecards.parent_id and parent.submitted
    ))
  );

create policy member_golf_save on public.member_golf_scorecards for update to authenticated
  using (not submitted and lgcc_private.is_member() and exists (select 1 from public.people p where p.id=person_id and p.user_id=(select auth.uid())))
  with check (lgcc_private.is_member() and exists (select 1 from public.people p where p.id=person_id and p.user_id=(select auth.uid())));

create function lgcc_private.stamp_member_scorecard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.revision <> old.revision + 1 then raise exception 'Reload the scorecard before saving.'; end if;
  new.updated_at := statement_timestamp();
  return new;
end;
$$;

create trigger stamp_member_scorecard before update on public.member_golf_scorecards
for each row execute function lgcc_private.stamp_member_scorecard();
