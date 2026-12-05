alter table public.golf_guest_requests
  add column group_guest_names text[],
  add column group_member_count smallint,
  add column group_revision integer not null default 0,
  add column proposed_guest_names text[],
  add column proposed_member_count smallint,
  add column change_state text check (change_state in ('pending','approved','declined','withdrawn')),
  add column change_note text,
  add constraint golf_guest_active_group_size check (
    (group_member_count is null and group_guest_names is null)
    or (group_member_count is not null and group_member_count between 1 and 5 and group_guest_names is not null
      and group_member_count + cardinality(group_guest_names) <= 5)
  );

create function lgcc_private.change_golf_guest_group(p_id uuid,p_revision integer,p_members integer,p_guests text[])
returns text language plpgsql security definer set search_path = '' as $$
declare
  request public.golf_guest_requests%rowtype;
  current_names text[];
  guests text[];
  changed boolean;
begin
  if (select auth.uid()) is null or not lgcc_private.is_member() then raise exception 'An active membership is required.'; end if;
  select g.* into request from public.golf_guest_requests g
  join public.people p on p.id=g.host_id
  where g.id=p_id and p.user_id=(select auth.uid()) and p.active and p.account_eligible and p.account_status='active'
  for update of g;
  if not found or request.status<>'approved' or request.play_date < (now() at time zone 'America/Chicago')::date then
    raise exception 'This guest group is unavailable.';
  end if;
  if p_revision is distinct from request.group_revision then raise exception 'This group changed. Refresh and try again.'; end if;

  if p_members is null and p_guests is null and request.change_state='pending' then
    update public.golf_guest_requests set group_revision=group_revision+1, change_state='withdrawn',
      proposed_member_count=null,proposed_guest_names=null,change_note=null where id=p_id;
    return 'withdrawn';
  end if;
  if request.change_state='pending' then raise exception 'Withdraw the pending change before editing this group.'; end if;
  if p_members is null or p_members not between 1 and 5 or p_guests is null or p_members+cardinality(p_guests)>5 then
    raise exception 'Groups are limited to five players and must include the host.';
  end if;
  if exists(select 1 from unnest(p_guests) as n(name) where name is null or length(btrim(name)) not between 1 and 80)
    or (select count(distinct lower(btrim(name))) from unnest(p_guests) as n(name))<>cardinality(p_guests) then
    raise exception 'Enter each guest once, using 1–80 characters per name.';
  end if;
  select coalesce(array_agg(btrim(name) order by position),'{}') into guests from unnest(p_guests) with ordinality as n(name,position);
  current_names:=coalesce(request.group_guest_names,request.guest_names);
  changed:=exists(
    select 1 from unnest(guests) as n(name)
    where not exists(select 1 from unnest(current_names) as c(name) where lower(btrim(c.name))=lower(n.name))
  );
  if changed then
    if p_members+cardinality(guests)<3 then raise exception 'A group needs at least three players to request another guest.'; end if;
    update public.golf_guest_requests set group_revision=group_revision+1, change_state='pending',
      proposed_member_count=p_members,proposed_guest_names=guests,change_note=null where id=p_id;
    return 'pending';
  end if;
  update public.golf_guest_requests set group_revision=group_revision+1,group_member_count=p_members,group_guest_names=guests,
    proposed_member_count=null,proposed_guest_names=null,change_state=null,change_note=null where id=p_id;
  return 'saved';
end;
$$;

create function lgcc_private.review_golf_guest_group(p_id uuid,p_revision integer,p_approve boolean,p_note text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not lgcc_private.has_role(
    array['super_admin','club_admin','department_manager','department_staff'],'pro_shop') then
    raise exception 'Pro Shop access is required.';
  end if;
  if p_approve is null or length(coalesce(p_note,''))>500 then raise exception 'Choose a decision and keep notes to 500 characters.'; end if;
  update public.golf_guest_requests set
    group_member_count=case when p_approve then proposed_member_count else group_member_count end,
    group_guest_names=case when p_approve then proposed_guest_names else group_guest_names end,
    change_state=case when p_approve then 'approved' else 'declined' end,
    change_note=nullif(btrim(p_note),''),
    group_revision=group_revision+1
  where id=p_id and group_revision=p_revision and status='approved' and change_state='pending'
    and play_date >= (now() at time zone 'America/Chicago')::date;
  return found;
end;
$$;

create function public.change_golf_guest_group(p_id uuid,p_revision integer,p_members integer,p_guests text[])
returns text language sql security invoker set search_path = '' as $$
  select lgcc_private.change_golf_guest_group(p_id,p_revision,p_members,p_guests)
$$;

create function public.review_golf_guest_group(p_id uuid,p_revision integer,p_approve boolean,p_note text)
returns boolean language sql security invoker set search_path = '' as $$
  select lgcc_private.review_golf_guest_group(p_id,p_revision,p_approve,p_note)
$$;

revoke all on function public.change_golf_guest_group(uuid,integer,integer,text[]),lgcc_private.change_golf_guest_group(uuid,integer,integer,text[]),
  public.review_golf_guest_group(uuid,integer,boolean,text),lgcc_private.review_golf_guest_group(uuid,integer,boolean,text) from public,anon;
grant execute on function public.change_golf_guest_group(uuid,integer,integer,text[]),lgcc_private.change_golf_guest_group(uuid,integer,integer,text[]),
  public.review_golf_guest_group(uuid,integer,boolean,text),lgcc_private.review_golf_guest_group(uuid,integer,boolean,text) to authenticated;
