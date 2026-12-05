create table public.member_inbox (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id),
  kind text not null check (kind in ('pickup','guests','calendar')),
  title text not null,
  message text,
  created_at timestamptz not null default statement_timestamp(),
  read_at timestamptz
);
create index member_inbox_recent on public.member_inbox(person_id,created_at desc);
create index member_inbox_unread on public.member_inbox(person_id) where read_at is null;

alter table public.member_inbox enable row level security;
revoke all on public.member_inbox from public,anon,authenticated;
grant select on public.member_inbox to authenticated;
grant update(read_at) on public.member_inbox to authenticated;

create policy member_inbox_select on public.member_inbox for select to authenticated using (
  lgcc_private.is_member() and exists(select 1 from public.people p where p.id=person_id and p.user_id=(select auth.uid()))
);
create policy member_inbox_mark_read on public.member_inbox for update to authenticated using (
  read_at is null and lgcc_private.is_member()
    and exists(select 1 from public.people p where p.id=person_id and p.user_id=(select auth.uid()))
) with check (
  read_at is not null and lgcc_private.is_member()
    and exists(select 1 from public.people p where p.id=person_id and p.user_id=(select auth.uid()))
);

create function lgcc_private.notify_member_workflow() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  recipient uuid;
  category text;
  heading text;
  body text;
begin
  if tg_table_name='restaurant_pickup_orders' then
    if new.status is not distinct from old.status or new.status not in ('ready','cancelled') then return new; end if;
    category:='pickup';
    recipient:=new.person_id;
    heading:=case new.status when 'ready' then 'Your order is ready for pickup' else 'Pickup order cancelled' end;
    body:='View your order in Dining.';
  elsif tg_table_name='golf_guest_requests' then
    category:='guests';
    recipient:=new.host_id;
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
    heading:='A spot opened on your waitlist';
    select e.name into body from public.club_events e where e.id=new.event_id;
  else return new;
  end if;
  insert into public.member_inbox(person_id,kind,title,message) values(recipient,category,heading,body);
  return new;
end;
$$;

revoke all on function lgcc_private.notify_member_workflow() from public,anon,authenticated;
create trigger notify_member_pickup after update of status on public.restaurant_pickup_orders
  for each row execute function lgcc_private.notify_member_workflow();
create trigger notify_member_guest after update of status,change_state on public.golf_guest_requests
  for each row execute function lgcc_private.notify_member_workflow();
create trigger notify_member_waitlist after update of status on public.event_registrations
  for each row execute function lgcc_private.notify_member_workflow();
