create table lgcc_private.member_logins (
  membership_id uuid primary key references public.memberships(id),
  person_id uuid not null unique references public.people(id),
  username text not null unique,
  email text not null unique,
  token_hash text unique,
  expires_at timestamptz not null,
  attempt_id uuid,
  attempt_expires_at timestamptz,
  user_id uuid unique references auth.users(id),
  login_bucket timestamptz,
  login_attempts integer not null default 0,
  check ((user_id is null) = (token_hash is not null))
);
alter table lgcc_private.member_logins enable row level security;
revoke all on lgcc_private.member_logins from public, anon, authenticated;

-- Serialize new links to the same membership, including links made by the office.
create function lgcc_private.guard_member_login()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.user_id is null or new.membership_id is null then return new; end if;
  if tg_op = 'UPDATE' then
    if new.user_id is not distinct from old.user_id
      and new.membership_id is not distinct from old.membership_id then return new; end if;
  end if;
  perform 1 from public.memberships m where m.id = new.membership_id for update;
  if exists (
    select 1 from lgcc_private.member_logins l
    where l.membership_id = new.membership_id and l.person_id <> new.id
      and (l.user_id is not null or l.expires_at > now())
  ) then
    raise exception 'This membership uses the primary member’s login.';
  end if;
  return new;
end;
$$;
create trigger guard_member_login
before insert or update of user_id,membership_id on public.people
for each row execute function lgcc_private.guard_member_login();

create function public.prepare_member_setup(p_number text,p_email text,p_hash text)
returns text language plpgsql security definer set search_path = '' as $$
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
    where m.membership_number=p_number and m.active for update;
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
$$;

create function public.claim_member_setup(p_hash text,p_attempt uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
    where lower(u.email)=invitation.email and u.raw_app_meta_data->>'lgcc_membership_setup'=invitation.membership_id::text;
  return jsonb_build_object('membership_id',invitation.membership_id,'email',invitation.email,'username',invitation.username,'existing_user',existing_auth);
end;
$$;

create function public.release_member_setup(p_hash text,p_attempt uuid)
returns void language sql security definer set search_path = '' as $$
  update lgcc_private.member_logins set attempt_id=null,attempt_expires_at=null
    where token_hash=p_hash and attempt_id=p_attempt
$$;

create function public.finish_member_setup(p_hash text,p_attempt uuid,p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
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
  update public.people p set user_id=p_user,account_status='active'
    where p.id=invitation.person_id and p.membership_id=household_id and p.membership_role='primary'
      and p.user_id is null and p.active and p.account_eligible;
  if not found then raise exception 'The primary member is no longer eligible.'; end if;
  update lgcc_private.member_logins set user_id=p_user,token_hash=null,attempt_id=null,attempt_expires_at=null
    where membership_id=household_id;
end;
$$;

create function public.member_login_email(p_username text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  login_email text;
begin
  update lgcc_private.member_logins l
    set login_bucket=case when l.login_bucket>now()-interval '5 minutes' then l.login_bucket else now() end,
        login_attempts=case when l.login_bucket>now()-interval '5 minutes' then l.login_attempts+1 else 1 end
    from public.people p,public.memberships m,auth.users u
    where l.username=p_username and l.user_id=u.id and l.person_id=p.id and p.user_id=u.id
      and m.id=l.membership_id and p.membership_id=m.id and m.active
      and p.active and p.account_eligible and p.account_status='active'
      and (l.login_bucket is null or l.login_bucket<=now()-interval '5 minutes' or l.login_attempts<10)
    returning u.email into login_email;
  return login_email;
end;
$$;

revoke all on function lgcc_private.guard_member_login() from public,anon,authenticated;
revoke all on function public.prepare_member_setup(text,text,text) from public,anon;
grant execute on function public.prepare_member_setup(text,text,text) to authenticated;
revoke all on function public.claim_member_setup(text,uuid),public.release_member_setup(text,uuid),
  public.finish_member_setup(text,uuid,uuid),public.member_login_email(text) from public,anon,authenticated;
grant execute on function public.claim_member_setup(text,uuid),public.release_member_setup(text,uuid),
  public.finish_member_setup(text,uuid,uuid),public.member_login_email(text) to service_role;
