alter table public.memberships add column removed_at timestamptz;
alter table public.memberships add constraint removed_membership_is_inactive
  check (removed_at is null or not active);
alter table public.people add column paused_by_membership boolean not null default false;

create or replace function lgcc_private.has_role(roles text[], dept text default null)
returns boolean
language sql stable security definer set search_path to ''
as $$
  select exists (
    select 1 from public.people p
    join public.role_assignments r on r.person_id = p.id
    left join public.memberships m on m.id = p.membership_id
    where p.user_id = (select auth.uid()) and p.active and p.account_eligible
      and p.account_status = 'active'
      and (p.membership_id is null or m.active)
      and r.active and r.role = any(roles)
      and (r.department_key is null or r.department_key = dept)
  )
$$;

create function lgcc_private.apply_membership_status()
returns trigger
language plpgsql security definer set search_path to ''
as $$
begin
  if auth.uid() is not null then
    if exists (
      select 1 from public.people p where p.membership_id = old.id and p.user_id = auth.uid()
    ) then
      raise exception 'Another administrator must change the status of your own membership.';
    end if;
    if not lgcc_private.has_role(array['super_admin']) and exists (
      select 1 from public.people p join public.role_assignments r on r.person_id = p.id
      where p.membership_id = old.id and r.active and r.role in ('super_admin', 'club_office')
    ) then
      raise exception 'A Super Admin must change the status of an office or Super Admin membership.' using errcode = '42501';
    end if;
  end if;

  if old.active and not new.active then
    update public.people set active = false, paused_by_membership = true
    where membership_id = old.id and active;
  elsif not old.active and new.active then
    update public.people set active = true, paused_by_membership = false
    where membership_id = old.id and paused_by_membership;
  end if;
  return new;
end
$$;

revoke all on function lgcc_private.apply_membership_status() from public, anon, authenticated;
create trigger apply_membership_status
  before update of active, removed_at on public.memberships
  for each row
  when (old.active is distinct from new.active or old.removed_at is distinct from new.removed_at)
  execute function lgcc_private.apply_membership_status();

create function public.change_membership_directory_status(p_ids uuid[], p_action text)
returns void
language plpgsql security definer set search_path to ''
as $$
declare
  changed integer;
begin
  if not lgcc_private.has_role(array['super_admin', 'club_office']) then
    raise exception 'Membership office access is required.' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('pause','reactivate','remove','restore')
    or coalesce(cardinality(p_ids), 0) not between 1 and 500 then
    raise exception 'Choose up to 500 memberships and a valid action.';
  end if;

  update public.memberships m
    set active = (p_action = 'reactivate'),
        removed_at = case when p_action = 'remove' then now() else null end
  where m.id = any(p_ids)
    and ((p_action = 'restore' and m.removed_at is not null)
      or (p_action <> 'restore' and m.removed_at is null));
  get diagnostics changed = row_count;
  if changed <> cardinality(p_ids) then
    raise exception 'The directory changed. Refresh and try again.';
  end if;
end
$$;

revoke all on function public.change_membership_directory_status(uuid[], text) from public, anon;
grant execute on function public.change_membership_directory_status(uuid[], text) to authenticated;
