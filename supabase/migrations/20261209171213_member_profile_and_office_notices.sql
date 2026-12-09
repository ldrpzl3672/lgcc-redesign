create table lgcc_private.member_profile_contacts (
  person_id uuid primary key references public.people(id) on delete cascade,
  contact jsonb not null
);

create table lgcc_private.member_profile_notices (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  changes jsonb not null,
  created_at timestamptz not null default now()
);

alter table lgcc_private.member_profile_contacts enable row level security;
alter table lgcc_private.member_profile_notices enable row level security;
revoke all on lgcc_private.member_profile_contacts, lgcc_private.member_profile_notices from public, anon, authenticated;

create function public.get_member_profile() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'name', concat_ws(' ', p.first_name, p.last_name),
    'number', m.membership_number,
    'level', m.membership_type,
    'contact', jsonb_build_object('email', u.email) || coalesce(c.contact, '{}'::jsonb),
    'family', coalesce((
      select jsonb_agg(jsonb_build_object('name', concat_ws(' ', f.first_name, f.last_name), 'relationship', f.membership_role)
        order by f.first_name, f.last_name)
      from public.people f where f.membership_id=m.id and f.active and f.id<>p.id
    ), '[]'::jsonb)
  )
  from public.people p
  join public.memberships m on m.id=p.membership_id and m.active
  join auth.users u on u.id=p.user_id
  left join lgcc_private.member_profile_contacts c on c.person_id=p.id
  where p.user_id=auth.uid() and p.active and p.account_status='active';
$$;

create function public.save_member_profile(p_contact jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid;
  previous jsonb;
  updated jsonb;
  changed jsonb;
begin
  select p.id into member_id
  from public.people p join public.memberships m on m.id=p.membership_id and m.active
  where p.user_id=auth.uid() and p.active and p.account_status='active'
  for update of p;
  if member_id is null then raise exception 'An active membership is required.' using errcode='42501'; end if;
  if jsonb_typeof(p_contact) is distinct from 'object' then raise exception 'Invalid contact information.'; end if;
  select (public.get_member_profile()->'contact') into previous;
  if exists (
    select 1 from jsonb_each(p_contact) e(key,value)
    where key not in ('address1','address2','city','region','postal','phone','email')
       or jsonb_typeof(value)<>'string' or length(value #>> '{}')>200
  ) then raise exception 'Invalid contact field.'; end if;
  updated := previous || coalesce((select jsonb_object_agg(key, trim(value)) from jsonb_each_text(p_contact)), '{}'::jsonb);
  if coalesce(updated->>'email','') !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Enter a valid contact email.';
  end if;
  select jsonb_object_agg(key,value) into changed from jsonb_each(updated) e(key,value)
    where coalesce(value #>> '{}','') is distinct from coalesce(previous->>key,'');
  if changed is not null then
    insert into lgcc_private.member_profile_contacts(person_id,contact) values(member_id,updated)
    on conflict (person_id) do update set contact=excluded.contact;
    insert into lgcc_private.member_profile_notices(person_id,changes) values(member_id,changed);
  end if;
  return jsonb_build_object('profile',public.get_member_profile(),'changed',changed is not null);
end;
$$;

create function public.list_member_profile_notices() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not lgcc_private.has_role(array['super_admin','club_admin','club_office']) then
    raise exception 'Not authorized.' using errcode='42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(n) order by n.created_at desc) from (
      select a.created_at,a.changes,concat_ws(' ', p.first_name,p.last_name) as name,m.membership_number as number
      from lgcc_private.member_profile_notices a join public.people p on p.id=a.person_id
      left join public.memberships m on m.id=p.membership_id
      order by a.created_at desc,a.id limit 100
    ) n
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.get_member_profile(), public.save_member_profile(jsonb), public.list_member_profile_notices() from public, anon;
grant execute on function public.get_member_profile(), public.save_member_profile(jsonb), public.list_member_profile_notices() to authenticated;
