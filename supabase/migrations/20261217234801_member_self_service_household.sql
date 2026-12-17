create or replace function public.get_member_profile()
returns jsonb
language sql stable security definer set search_path to ''
as $$
  select jsonb_build_object(
    'name', concat_ws(' ', p.first_name, p.last_name),
    'number', m.membership_number,
    'level', m.membership_type,
    'contact', jsonb_build_object('email', u.email) || coalesce(c.contact, '{}'::jsonb),
    'can_manage_family', p.membership_role = 'primary' and p.account_eligible,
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

create function public.add_my_household_member(p_first text, p_last text, p_relationship text)
returns jsonb
language plpgsql security definer set search_path to ''
as $$
declare
  actor uuid;
  household uuid;
  given_name text := btrim(p_first);
  family_name text := btrim(p_last);
begin
  if nullif(given_name,'') is null or nullif(family_name,'') is null
     or length(given_name)>80 or length(family_name)>80 then
    raise exception 'Enter a first and last name.';
  end if;
  if p_relationship is null or p_relationship not in ('spouse','dependent','other') then
    raise exception 'Choose a relationship.';
  end if;

  select p.id,m.id into actor,household
  from public.people p join public.memberships m on m.id=p.membership_id
  where p.user_id=auth.uid() and p.active and p.account_eligible and p.account_status='active'
    and p.membership_role='primary' and m.active and m.removed_at is null
  for update of m;
  if actor is null then
    raise exception 'Only the primary member of an active household can add family members.' using errcode='42501';
  end if;

  if exists (
    select 1 from public.people p where p.membership_id=household
      and lower(btrim(p.first_name))=lower(given_name) and lower(btrim(p.last_name))=lower(family_name)
  ) then
    raise exception 'This person is already on the household record. Contact the club office if their record needs updating.';
  end if;

  insert into public.people(membership_id,first_name,last_name,membership_role,account_eligible)
  values(household,given_name,family_name,p_relationship,false);

  insert into lgcc_private.member_profile_notices(person_id,changes)
  values(actor,jsonb_build_object('family_added',concat_ws(' ',given_name,family_name),
    'family_relationship',p_relationship));

  return public.get_member_profile();
end
$$;

revoke all on function public.add_my_household_member(text,text,text) from public, anon;
grant execute on function public.add_my_household_member(text,text,text) to authenticated;
