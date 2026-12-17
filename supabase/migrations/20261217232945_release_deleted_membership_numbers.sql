alter table public.memberships alter column membership_number drop not null;

create function lgcc_private.auth_from_removed_membership(p_user uuid)
returns boolean
language sql stable set search_path to ''
as $$
  select exists (
    select 1 from public.people p
    join public.memberships m on m.id = p.membership_id
    where p.user_id = p_user and m.removed_at is not null and not p.active
  ) and not exists (
    select 1 from public.people p
    left join public.memberships m on m.id = p.membership_id
    where p.user_id = p_user and m.removed_at is null
  ) and not exists (
    select 1 from lgcc_private.shared_staff_logins s where s.user_id = p_user
  )
$$;

revoke all on function lgcc_private.auth_from_removed_membership(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.change_membership_directory_status(p_ids uuid[], p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  changed integer;
begin
  if not lgcc_private.has_role(array['super_admin', 'club_office']) then
    raise exception 'Membership office access is required.' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('pause','reactivate','remove')
    or coalesce(cardinality(p_ids), 0) not between 1 and 500 then
    raise exception 'Choose up to 500 memberships and a valid action.';
  end if;

  update public.memberships m
    set active = (p_action = 'reactivate'),
        removed_at = case when p_action = 'remove' then now() else null end,
        membership_number = case when p_action = 'remove' then null else m.membership_number end
  where m.id = any(p_ids) and m.removed_at is null;
  get diagnostics changed = row_count;
  if changed <> cardinality(p_ids) then
    raise exception 'The directory changed. Refresh and try again.';
  end if;
  if p_action = 'remove' then
    delete from lgcc_private.member_setup_mail where membership_id = any(p_ids);
    delete from lgcc_private.member_logins where membership_id = any(p_ids);
  end if;
end
$function$;
CREATE OR REPLACE FUNCTION public.prepare_member_setup(p_number text, p_email text, p_hash text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  household public.memberships%rowtype;
  person public.people%rowtype;
  existing lgcc_private.member_logins%rowtype;
  login_name text;
begin
  if not lgcc_private.has_role(array['super_admin','club_office']) then
    raise exception 'Membership office access is required.' using errcode='42501';
  end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid setup code.'; end if;
  if p_email is null or length(p_email)>254 or p_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    raise exception 'Enter the primary member’s email address.';
  end if;
  select * into household from public.memberships m
    where m.membership_number=lgcc_private.normalized_membership_number(p_number) and m.active for update;
  if not found then raise exception 'No active membership matches that number.'; end if;
  select * into strict person from public.people p
    where p.membership_id=household.id and p.membership_role='primary' and p.active and p.account_eligible;
  select * into existing from lgcc_private.member_logins l where l.membership_id=household.id for update;
  if existing.user_id is not null or exists (
    select 1 from public.people p where p.membership_id=household.id and p.user_id is not null
  ) then raise exception 'This membership already has a login.'; end if;
  if existing.attempt_expires_at>now() then raise exception 'This member is setting up their account. Try again in a few minutes.'; end if;
  if exists (
    select 1 from auth.users u where lower(u.email)=lower(p_email)
    and u.raw_app_meta_data->>'lgcc_membership_setup' is distinct from household.id::text
    and not lgcc_private.auth_from_removed_membership(u.id)
  ) then raise exception 'An account already uses this email address. Review it before preparing a setup link.'; end if;

  login_name:=left(lower(regexp_replace(
    translate(lower(person.last_name),'àáâäãåèéêëìíîïòóôöõùúûüñç','aaaaaaeeeeiiiiooooouuuunc'),
    '[^a-z]','','g')),3)||lower(household.membership_number);
  if existing.person_id=person.id then login_name:=existing.username; end if;
  if login_name !~ '^[a-z]{1,3}[a-z0-9][a-z0-9._-]{0,39}$' then
    raise exception 'Check the primary member’s last name and membership number.';
  end if;
  insert into lgcc_private.member_logins as l
    (membership_id,person_id,username,email,token_hash,expires_at)
    values(household.id,person.id,login_name,lower(p_email),p_hash,now()+interval '7 days')
    on conflict (membership_id) do update
    set person_id=excluded.person_id, username=excluded.username,email=excluded.email,
        token_hash=excluded.token_hash,expires_at=excluded.expires_at,
        attempt_id=null,attempt_expires_at=null;
  return login_name;
exception
  when no_data_found or too_many_rows then raise exception 'This membership needs exactly one eligible primary member.';
  when unique_violation then raise exception 'Another membership uses this username or email. Review the roster.';
end;
$function$;
CREATE OR REPLACE FUNCTION public.claim_member_setup(p_hash text, p_attempt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  invitation lgcc_private.member_logins%rowtype;
  existing_auth uuid;
begin
  update lgcc_private.member_logins l
    set attempt_id=p_attempt,attempt_expires_at=now()+interval '3 minutes'
    where l.token_hash=p_hash and l.expires_at>now()
      and (l.attempt_expires_at is null or l.attempt_expires_at<=now())
      and exists (select 1 from public.memberships m join public.people p on p.id=l.person_id
        where m.id=l.membership_id and m.active and p.active and p.account_eligible
          and p.membership_id=m.id and p.membership_role='primary')
      and not exists (select 1 from public.people p where p.membership_id=l.membership_id and p.user_id is not null)
    returning * into invitation;
  if not found then return null; end if;
  select u.id into existing_auth from auth.users u
    where lower(u.email)=invitation.email
      and (u.raw_app_meta_data->>'lgcc_membership_setup'=invitation.membership_id::text
        or lgcc_private.auth_from_removed_membership(u.id));
  return jsonb_build_object('membership_id',invitation.membership_id,'email',invitation.email,'username',invitation.username,'existing_user',existing_auth);
end;
$function$;
CREATE OR REPLACE FUNCTION public.finish_member_setup(p_hash text, p_attempt uuid, p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  invitation lgcc_private.member_logins%rowtype;
  household_id uuid;
begin
  select membership_id into strict household_id from lgcc_private.member_logins where token_hash=p_hash;
  perform 1 from public.memberships where id=household_id and active for update;
  if not found then raise exception 'The membership is inactive.'; end if;
  select * into strict invitation from lgcc_private.member_logins
    where membership_id=household_id and token_hash=p_hash and attempt_id=p_attempt
      and expires_at>now() and attempt_expires_at>now() for update;
  if not exists (
    select 1 from auth.users u where u.id=p_user and lower(u.email)=invitation.email
      and u.raw_app_meta_data->>'lgcc_membership_setup'=household_id::text
  ) or exists (select 1 from public.people p where p.membership_id=household_id and p.user_id is not null) then
    raise exception 'This membership already has an account or the invitation is invalid.';
  end if;
  -- Reuse the verified identity without reactivating an old membership or its roles.
  if lgcc_private.auth_from_removed_membership(p_user) then
    update public.people p set user_id = null
    from public.memberships m
    where p.user_id = p_user and p.membership_id = m.id and m.removed_at is not null;
  end if;
  update public.people p set user_id=p_user,account_status='active'
    where p.id=invitation.person_id and p.membership_id=household_id and p.membership_role='primary'
      and p.user_id is null and p.active and p.account_eligible;
  if not found then raise exception 'The primary member is no longer eligible.'; end if;
  update lgcc_private.member_logins set user_id=p_user,token_hash=null,attempt_id=null,attempt_expires_at=null
    where membership_id=household_id;
end;
$function$;

-- Previously removed households retain historical references but no number or invitation.
update public.memberships set membership_number = null where removed_at is not null;
delete from lgcc_private.member_setup_mail d using public.memberships m
where d.membership_id = m.id and m.removed_at is not null;
delete from lgcc_private.member_logins l using public.memberships m
where l.membership_id = m.id and m.removed_at is not null;

alter table public.memberships add constraint membership_number_required_until_removal
  check ((membership_number is not null) = (removed_at is null));
