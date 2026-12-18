-- Preserve existing family submissions by linking their notices to an unambiguous roster row.
with matches as (
  select n.id as notice_id, f.id as family_id, count(*) over (partition by n.id) as matches
  from lgcc_private.member_profile_notices n
  join public.people requester on requester.id = n.person_id
  join public.people f on f.membership_id = requester.membership_id
  where n.changes ? 'family_added' and not (n.changes ? 'family_person_id')
    and f.membership_role = n.changes->>'family_relationship'
    and f.membership_role <> 'primary' and f.account_status = 'pending'
    and not f.account_eligible and f.user_id is null
    and lower(concat_ws(' ', f.first_name, f.last_name)) = lower(n.changes->>'family_added')
)
update lgcc_private.member_profile_notices n
set changes = n.changes || jsonb_build_object('family_person_id', matches.family_id)
from matches where matches.notice_id = n.id and matches.matches = 1;

create view lgcc_private.pending_family_requests with (security_invoker = true) as
select distinct on (f.id)
  f.id as person_id, m.id as membership_id, m.membership_number,
  concat_ws(' ', f.first_name, f.last_name) as family_name, f.membership_role as relationship,
  concat_ws(' ', requester.first_name, requester.last_name) as requested_by, n.created_at
from public.people f
join public.memberships m on m.id = f.membership_id and m.active and m.removed_at is null
join public.people requester on requester.membership_id = m.id and requester.id <> f.id
join lgcc_private.member_profile_notices n on n.person_id = requester.id
  and n.changes->>'family_person_id' = f.id::text
where f.membership_role <> 'primary' and f.account_status = 'pending'
  and not f.account_eligible and f.user_id is null
order by f.id, n.created_at desc, n.id;

revoke all on lgcc_private.pending_family_requests from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.add_my_household_member(p_first text, p_last text, p_relationship text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid;
  household uuid;
  family_person uuid;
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

  insert into public.people(membership_id,first_name,last_name,membership_role,account_eligible,active)
  values(household,given_name,family_name,p_relationship,false,false)
  returning id into family_person;

  insert into lgcc_private.member_profile_notices(person_id,changes)
  values(actor,jsonb_build_object('family_added',concat_ws(' ',given_name,family_name),
    'family_relationship',p_relationship,'family_person_id',family_person));

  return public.get_member_profile();
end
$function$;

CREATE OR REPLACE FUNCTION public.get_member_profile()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'name', concat_ws(' ', p.first_name, p.last_name),
    'number', m.membership_number,
    'level', m.membership_type,
    'contact', jsonb_build_object('email', u.email) || coalesce(c.contact, '{}'::jsonb),
    'can_manage_family', p.membership_role = 'primary' and p.account_eligible,
    'family', coalesce((
      select jsonb_agg(jsonb_build_object('name', concat_ws(' ', f.first_name, f.last_name), 'relationship', f.membership_role,
        'pending_approval', requests.person_id is not null)
        order by f.first_name, f.last_name)
      from public.people f
      left join lgcc_private.pending_family_requests requests on requests.person_id=f.id
      where f.membership_id=m.id and (f.active or requests.person_id is not null) and f.id<>p.id
    ), '[]'::jsonb)
  )
  from public.people p
  join public.memberships m on m.id=p.membership_id and m.active
  join auth.users u on u.id=p.user_id
  left join lgcc_private.member_profile_contacts c on c.person_id=p.id
  where p.user_id=auth.uid() and p.active and p.account_status='active';
$function$;

create function lgcc_private.family_requests(p_person uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  household uuid;
begin
  if auth.uid() is null or not lgcc_private.has_role(array['super_admin']) then
    raise exception 'Super Admin access is required.' using errcode = '42501';
  end if;

  if p_person is null then
    return coalesce((
      select jsonb_agg(to_jsonb(r) - 'membership_id' order by r.created_at, r.person_id)
      from lgcc_private.pending_family_requests r
    ), '[]'::jsonb);
  end if;

  select m.id into household
  from public.memberships m
  join lgcc_private.pending_family_requests r on r.membership_id = m.id
  where r.person_id = p_person and m.active and m.removed_at is null
  for update of m;

  update public.people f
  set active = true, account_status = 'active'
  where f.id = p_person and f.membership_id = household
    and f.account_status = 'pending' and not f.account_eligible and f.user_id is null
    and exists (select 1 from lgcc_private.pending_family_requests r where r.person_id = f.id);
  if not found then
    raise exception 'This request is no longer pending for an active membership.';
  end if;
  return null;
end;
$$;

create function public.list_family_member_requests()
returns jsonb language sql security invoker set search_path = ''
as $$ select lgcc_private.family_requests(null::uuid); $$;

create function public.approve_family_member_request(p_person uuid)
returns void language plpgsql security invoker set search_path = ''
as $$
begin
  if p_person is null then raise exception 'Choose a family member request.'; end if;
  perform lgcc_private.family_requests(p_person);
end;
$$;

revoke all on function lgcc_private.family_requests(uuid), public.list_family_member_requests(),
  public.approve_family_member_request(uuid) from public, anon, authenticated;
grant execute on function lgcc_private.family_requests(uuid), public.list_family_member_requests(),
  public.approve_family_member_request(uuid) to authenticated;
