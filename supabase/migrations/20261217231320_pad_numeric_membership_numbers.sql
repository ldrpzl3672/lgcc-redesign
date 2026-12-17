create function lgcc_private.normalized_membership_number(p_number text)
returns text
language sql immutable strict set search_path to ''
as $$
  select case when btrim(p_number) ~ '^[0-9]{1,3}$'
    then lpad(btrim(p_number),4,'0') else btrim(p_number) end
$$;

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
CREATE OR REPLACE FUNCTION public.create_primary_member(p_member jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  number text := lgcc_private.normalized_membership_number(p_member->>'number');
  first_name text := btrim(p_member->>'first_name');
  last_name text := btrim(p_member->>'last_name');
  email_address text := lower(btrim(p_member->>'email'));
  phone_number text := nullif(btrim(p_member->>'phone'),'');
  level text := p_member->>'level';
  selected_access text[];
  household uuid;
  person uuid;
  username text;
begin
  if not lgcc_private.has_role(array['super_admin','club_office']) then
    raise exception 'Membership office access is required.' using errcode='42501';
  end if;
  if nullif(number,'') is null or length(number)>40
    or nullif(first_name,'') is null or length(first_name)>80
    or nullif(last_name,'') is null or length(last_name)>80
    or nullif(email_address,'') is null or coalesce(length(phone_number),0)>40 then
    raise exception 'Check the first name, last name, member number, email and cell phone.';
  end if;
  if level is null or level not in ('full','social','dining') then
    raise exception 'Choose Full, Social, or Dining Membership.';
  end if;
  select array(select jsonb_array_elements_text(coalesce(p_member->'permissions','[]'))) into selected_access;

  perform pg_advisory_xact_lock(hashtextextended(lower(number),1));
  if exists(select 1 from public.memberships m where lower(m.membership_number)=lower(number)) then
    raise exception 'This membership number is already in the directory.';
  end if;
  insert into public.memberships(membership_number,household_name,membership_type)
    values(number,last_name,level) returning id into household;
  insert into public.people(membership_id,first_name,last_name,membership_role)
    values(household,first_name,last_name,'primary') returning id into person;
  insert into lgcc_private.member_profile_contacts(person_id,contact)
    values(person,jsonb_strip_nulls(jsonb_build_object('email',email_address,'phone',phone_number)));
  perform public.save_directory_member_access(person,null,selected_access,'{}');
  -- Reserve the login name immediately. Issue a usable link when the office prepares the email.
  username:=public.prepare_member_setup(number,email_address,
    replace(gen_random_uuid()::text || gen_random_uuid()::text,'-',''));
  update lgcc_private.member_logins l set expires_at=now() where l.membership_id=household;
  return jsonb_build_object('number',number,'username',username);
end;
$function$;
CREATE OR REPLACE FUNCTION public.reserve_member_setup_email(p_number text, p_email text, p_hash text, p_delivery uuid, p_resend boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  household uuid;
  current_link lgcc_private.member_logins%rowtype;
  delivery lgcc_private.member_setup_mail%rowtype;
  login_name text;
begin
  if not public.can_send_member_setup_email() then
    raise exception 'Membership office access is required.' using errcode='42501';
  end if;
  select m.id into household from public.memberships m where m.membership_number=lgcc_private.normalized_membership_number(p_number) and m.active for update;
  if not found then raise exception 'No active membership matches that number.'; end if;
  select * into current_link from lgcc_private.member_logins where membership_id=household for update;
  if current_link.user_id is not null or exists(select 1 from public.people p where p.membership_id=household and p.user_id is not null) then
    raise exception 'This membership already has a login.';
  end if;
  if not exists (
    select 1 from public.people p where p.membership_id=household and p.active
      and p.account_eligible and p.membership_role='primary' and p.account_status='pending'
  ) then raise exception 'This membership needs an eligible primary member awaiting setup.'; end if;
  select * into delivery from lgcc_private.member_setup_mail where membership_id=household;
  if current_link.expires_at>now() and current_link.token_hash=delivery.token_hash then
    if lower(p_email) is distinct from current_link.email and delivery.accepted_at is null then
      raise exception 'This membership has a pending email. Retry using its original email address.';
    end if;
    if delivery.accepted_at is null and delivery.requested_at>now()-interval '23 hours' then
      return jsonb_build_object('id',delivery.delivery_id,'hash',delivery.token_hash,
        'email',current_link.email,'username',current_link.username,'state','pending');
    end if;
    if not coalesce(p_resend,false) then
      return jsonb_build_object('username',current_link.username,
        'state',case when delivery.accepted_at is null then 'needs_resend' else 'sent' end);
    end if;
  end if;
  login_name:=public.prepare_member_setup(p_number,p_email,p_hash);
  insert into lgcc_private.member_setup_mail(membership_id,delivery_id,token_hash)
    values(household,p_delivery,p_hash)
    on conflict(membership_id) do update set delivery_id=excluded.delivery_id,
      token_hash=excluded.token_hash,requested_at=now(),accepted_at=null;
  return jsonb_build_object('id',p_delivery,'hash',p_hash,'email',lower(p_email),'username',login_name,'state','pending');
end;
$function$;

-- Backfill numbers in place so prior links and usernames stay valid.
update public.memberships
set membership_number = lgcc_private.normalized_membership_number(membership_number)
where membership_number ~ '^[0-9]{1,3}$';
