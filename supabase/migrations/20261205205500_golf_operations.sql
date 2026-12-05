alter table public.golf_checkins
  add column cart_id uuid,
  add column ended_at timestamptz,
  add constraint golf_walking_without_cart check (cart_type <> 'walking' or cart_id is null);

create unique index golf_one_active_checkin_per_day
  on public.golf_checkins (person_id, played_on) where ended_at is null;

alter table public.golf_guest_requests add column member_count smallint;

revoke all on public.golf_checkins, public.golf_guest_requests from anon;
revoke update on public.golf_checkins from authenticated;
grant update (ended_at) on public.golf_checkins to authenticated;
revoke insert, update on public.golf_guest_requests from authenticated;
grant insert (host_id, play_date, guest_names, member_count) on public.golf_guest_requests to authenticated;
grant update (status, staff_note) on public.golf_guest_requests to authenticated;

alter policy checkin_add on public.golf_checkins with check (
  created_by = (select auth.uid())
  and played_on = (now() at time zone 'America/Chicago')::date
  and ended_at is null
  and (
    lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'], 'pro_shop')
    or (
      lgcc_private.is_member()
      and (cart_type = 'walking' or cart_id = id)
      and exists (select 1 from public.people p where p.id = person_id and p.user_id = (select auth.uid()) and p.active and p.account_status = 'active')
      and exists (select 1 from public.facility_status f where f.facility = 'course' and f.status in ('open','holes_closed') and cardinality(f.weather_delays) = 0)
    )
  )
);

create policy golf_checkin_end on public.golf_checkins for update to authenticated
  using (
    ended_at is null and played_on = (now() at time zone 'America/Chicago')::date
    and (
      lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'], 'pro_shop')
      or (lgcc_private.is_member() and exists (select 1 from public.people p where p.id = person_id and p.user_id = (select auth.uid()) and p.active and p.account_status = 'active'))
    )
  )
  with check (ended_at is not null);

create function lgcc_private.stamp_golf_checkout() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.ended_at := statement_timestamp();
  return new;
end;
$$;

create trigger stamp_golf_checkout before update of ended_at on public.golf_checkins
  for each row execute function lgcc_private.stamp_golf_checkout();

alter table public.golf_guest_requests
  add constraint golf_guest_group_size check (
    member_count is null or (member_count between 1 and 4 and member_count + cardinality(guest_names) between 3 and 5)
  );

alter policy guest_add on public.golf_guest_requests with check (
  status = 'pending' and member_count is not null
  and play_date >= (now() at time zone 'America/Chicago')::date
  and lgcc_private.is_member()
  and exists (select 1 from public.people p where p.id = host_id and p.user_id = (select auth.uid()) and p.active and p.account_status = 'active')
);
