create function public.create_primary_member(p_member jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  number text := btrim(p_member->>'number');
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
$$;

create function public.import_primary_members(p_members jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  entry record;
  imported jsonb := '[]';
begin
  if not lgcc_private.has_role(array['super_admin','club_office']) then
    raise exception 'Membership office access is required.' using errcode='42501';
  end if;
  if jsonb_typeof(p_members) is distinct from 'array' or jsonb_array_length(p_members) not between 1 and 250 then
    raise exception 'Import 1–250 primary members at a time.';
  end if;
  for entry in select value, ordinality from jsonb_array_elements(p_members) with ordinality
  loop
    begin
      imported:=imported||jsonb_build_array(public.create_primary_member(entry.value));
    exception when others then
      raise exception 'Member % (row %): %',coalesce(entry.value->>'number',''),entry.ordinality+1,sqlerrm;
    end;
  end loop;
  return imported;
end;
$$;

create function public.list_pending_member_setup(p_include_prepared boolean default false)
returns table (number text,email text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not lgcc_private.has_role(array['super_admin','club_office']) then
    raise exception 'Membership office access is required.' using errcode='42501';
  end if;
  return query
    select m.membership_number,l.email
    from lgcc_private.member_logins l
    join public.people p on p.id=l.person_id and p.membership_id=l.membership_id
    join public.memberships m on m.id=l.membership_id
    where l.user_id is null and (p_include_prepared or l.expires_at<=now())
      and (l.attempt_expires_at is null or l.attempt_expires_at<=now())
      and m.active and p.active and p.account_eligible and p.membership_role='primary'
      and p.account_status='pending'
      and not exists(select 1 from public.people linked where linked.membership_id=m.id and linked.user_id is not null)
    order by m.membership_number;
end;
$$;

create function public.member_setup_username(p_hash text)
returns text language sql stable security definer set search_path='' as $$
  select l.username from lgcc_private.member_logins l
  join public.people p on p.id=l.person_id and p.membership_id=l.membership_id
  join public.memberships m on m.id=l.membership_id
  where p_hash ~ '^[0-9a-f]{64}$' and l.token_hash=p_hash and l.expires_at>now()
    and m.active and p.active and p.account_eligible and p.membership_role='primary'
    and not exists(select 1 from public.people linked where linked.membership_id=m.id and linked.user_id is not null)
$$;

revoke all on function public.create_primary_member(jsonb),public.import_primary_members(jsonb),
  public.list_pending_member_setup(boolean) from public,anon;
grant execute on function public.create_primary_member(jsonb),public.import_primary_members(jsonb),
  public.list_pending_member_setup(boolean) to authenticated;
revoke all on function public.member_setup_username(text) from public;
grant execute on function public.member_setup_username(text) to anon,authenticated;
