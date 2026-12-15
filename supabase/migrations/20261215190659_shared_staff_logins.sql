create table lgcc_private.shared_staff_logins (
  username text primary key check (username ~ '^[a-z][a-z0-9_-]{3,31}$'),
  department_key text not null references public.departments(key)
    check (department_key in ('pro_shop','restaurant','pool','lga')),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  login_bucket timestamptz,
  login_attempts integer not null default 0
);
alter table lgcc_private.shared_staff_logins enable row level security;
revoke all on lgcc_private.shared_staff_logins from public, anon, authenticated;

create function public.can_create_shared_staff_login()
returns boolean language sql stable security definer set search_path = '' as $$
  select lgcc_private.has_role(array['super_admin'])
$$;

create function public.shared_staff_auth_candidate(p_username text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('user_id',u.id,'department',u.raw_app_meta_data->>'lgcc_shared_staff_department',
    'registered',exists(select 1 from lgcc_private.shared_staff_logins s where s.user_id=u.id))
  from auth.users u
  where lower(u.email)=p_username || '@lgcc-staff.example'
$$;

create function public.register_shared_staff_login(p_username text,p_department text,p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  person uuid;
  staff_name text;
begin
  if not lgcc_private.has_role(array['super_admin']) then
    raise exception 'Super Admin access is required.' using errcode = '42501';
  end if;
  if p_username is null or p_username !~ '^[a-z][a-z0-9_-]{3,31}$' then raise exception 'Choose a valid staff username.'; end if;
  staff_name := case p_department when 'pro_shop' then 'Pro Shop' when 'restaurant' then 'Restaurant'
    when 'pool' then 'Pool' when 'lga' then 'LGA' end;
  if staff_name is null or not exists (
    select 1 from auth.users where id=p_user and email=p_username || '@lgcc-staff.example'
      and raw_app_meta_data->>'lgcc_shared_staff_department'=p_department
  ) then raise exception 'Invalid shared staff identity.'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_username,0));
  if exists(select 1 from lgcc_private.member_logins where username=p_username) then
    raise exception 'That username is in use by a membership.';
  end if;

  insert into lgcc_private.shared_staff_logins(username,department_key,user_id)
    values(p_username,p_department,p_user);
  insert into public.people(user_id,first_name,last_name,account_status)
    values(p_user,staff_name,'Staff','active') returning id into person;
  perform public.set_staff_permission(person,'department_staff',p_department,true);
end;
$$;

create function lgcc_private.reserve_member_username()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.username,0));
  if exists (select 1 from lgcc_private.shared_staff_logins where username=new.username) then
    raise exception 'That username is in use by a shared staff account.' using errcode='23505';
  end if;
  return new;
end;
$$;
create trigger reserve_member_username before insert or update of username on lgcc_private.member_logins
for each row execute function lgcc_private.reserve_member_username();

create function public.shared_staff_login_email(p_username text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  login_email text;
begin
  update lgcc_private.shared_staff_logins s
    set login_bucket=case when s.login_bucket>now()-interval '5 minutes' then s.login_bucket else now() end,
        login_attempts=case when s.login_bucket>now()-interval '5 minutes' then s.login_attempts+1 else 1 end
    from auth.users u join public.people p on p.user_id=u.id and p.membership_id is null
    join public.role_assignments r on r.person_id=p.id and r.role='department_staff' and r.active
    where s.user_id=u.id and r.department_key=s.department_key and s.username=p_username
      and p.active and p.account_eligible and p.account_status='active'
      and (s.login_bucket is null or s.login_bucket<=now()-interval '5 minutes' or s.login_attempts<10)
    returning u.email into login_email;
  return login_email;
end;
$$;

create function lgcc_private.guard_shared_staff_membership()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.membership_id is not null and exists (
    select 1 from lgcc_private.shared_staff_logins s where s.user_id=new.user_id
  ) then
    raise exception 'Shared staff accounts cannot be linked to a membership.';
  end if;
  return new;
end;
$$;
create trigger guard_shared_staff_membership before insert or update of user_id,membership_id on public.people
for each row execute function lgcc_private.guard_shared_staff_membership();

create function lgcc_private.guard_shared_staff_department()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  department text;
begin
  select s.department_key into department from lgcc_private.shared_staff_logins s
  join public.people p on p.user_id=s.user_id where p.id=new.person_id;
  if found and new.active and (new.role <> 'department_staff' or new.department_key is distinct from department) then
    raise exception 'A shared staff account can access only its assigned department.';
  end if;
  return new;
end;
$$;
create trigger guard_shared_staff_department before insert or update on public.role_assignments
for each row execute function lgcc_private.guard_shared_staff_department();

revoke all on function public.can_create_shared_staff_login(),public.register_shared_staff_login(text,text,uuid) from public,anon;
grant execute on function public.can_create_shared_staff_login(),public.register_shared_staff_login(text,text,uuid) to authenticated;
revoke all on function public.shared_staff_auth_candidate(text),public.shared_staff_login_email(text) from public,anon,authenticated;
grant execute on function public.shared_staff_auth_candidate(text),public.shared_staff_login_email(text) to service_role;
revoke all on function lgcc_private.reserve_member_username(),lgcc_private.guard_shared_staff_membership(),lgcc_private.guard_shared_staff_department()
  from public,anon,authenticated;
