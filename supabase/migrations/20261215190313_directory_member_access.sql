create function lgcc_private.normalized_membership_level(p_type text)
returns text language sql immutable set search_path = '' as $$
  select regexp_replace(lower(btrim(coalesce(p_type, ''))), ' membership$', '')
$$;

create function lgcc_private.directory_admin_permissions()
returns table (permission text, role_name text, department text)
language sql immutable set search_path = '' as $$
  values ('pro_shop','department_staff','pro_shop'), ('restaurant','department_staff','restaurant'),
         ('pool','department_staff','pool'), ('lga','department_staff','lga'),
         ('calendar','calendar_admin',null), ('membership','club_office',null), ('board','board_member',null)
$$;

create function public.get_directory_member_access(p_person uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not lgcc_private.has_role(array['super_admin','club_office']) then
    raise exception 'Membership office access is required.' using errcode='42501';
  end if;
  return (
    select jsonb_build_object(
      'level',lgcc_private.normalized_membership_level(m.membership_type),
      'permissions',coalesce((
        select jsonb_agg(d.permission order by d.permission)
        from lgcc_private.directory_admin_permissions() d
        where exists (
          select 1 from public.role_assignments r where r.person_id=p.id and r.active
            and r.department_key is not distinct from d.department
            and (r.role=d.role_name or (d.department is not null and r.role='department_manager'))
        )
      ),'[]'::jsonb)
    )
    from public.people p join public.memberships m on m.id=p.membership_id
    where p.id=p_person
  );
end;
$$;

create function public.save_directory_member_access(
  p_person uuid,p_level text,p_grant text[] default '{}',p_revoke text[] default '{}'
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  target public.people%rowtype;
  item record;
  changed record;
begin
  if not lgcc_private.has_role(array['super_admin','club_office']) then
    raise exception 'Membership office access is required.' using errcode='42501';
  end if;
  if (cardinality(p_grant)>0 or cardinality(p_revoke)>0)
    and not lgcc_private.has_role(array['super_admin']) then
    raise exception 'Super Admin access is required to change admin permissions.' using errcode='42501';
  end if;
  if p_level is not null and p_level not in ('full','social','dining') then
    raise exception 'Choose Full, Social, or Dining Membership.';
  end if;
  if p_grant && p_revoke or exists (
    select 1 from unnest(p_grant || p_revoke) k
    where not exists (select 1 from lgcc_private.directory_admin_permissions() d where d.permission=k)
  ) then raise exception 'Invalid admin permission.'; end if;

  select * into strict target from public.people where id=p_person and membership_id is not null for update;
  if cardinality(p_grant)>0 and (not target.active or not target.account_eligible or target.account_status in ('disabled','locked')) then
    raise exception 'This person must be eligible for a login before adding admin access.';
  end if;
  if p_level is not null then
    update public.memberships set membership_type=p_level
    where id=target.membership_id and membership_type is distinct from p_level;
  end if;

  for item in select * from lgcc_private.directory_admin_permissions()
    where permission=any(p_grant) or permission=any(p_revoke)
  loop
    if item.permission=any(p_revoke) then
      for changed in
        update public.role_assignments r set active=false
        where r.person_id=p_person and r.active and r.department_key is not distinct from item.department
          and (r.role=item.role_name or (item.department is not null and r.role='department_manager'))
        returning r.role,r.department_key
      loop
        insert into lgcc_private.staff_role_audit(actor,person_id,role,department_key,active)
        values(auth.uid(),p_person,changed.role,changed.department_key,false);
      end loop;
    elsif not exists (
      select 1 from public.role_assignments r where r.person_id=p_person and r.active
        and r.department_key is not distinct from item.department
        and (r.role=item.role_name or (item.department is not null and r.role='department_manager'))
    ) then
      insert into public.role_assignments(person_id,role,department_key,active)
      values(p_person,item.role_name,item.department,true)
      on conflict(person_id,role,department_key) do update set active=true;
      insert into lgcc_private.staff_role_audit(actor,person_id,role,department_key,active)
      values(auth.uid(),p_person,item.role_name,item.department,true);
    end if;
  end loop;
end;
$$;

create function public.add_directory_member(
  p_membership uuid,p_first text,p_last text,p_relationship text,p_eligible boolean,p_level text,p_grant text[]
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  person_id uuid;
begin
  if not lgcc_private.has_role(array['super_admin','club_office']) then
    raise exception 'Membership office access is required.' using errcode='42501';
  end if;
  if nullif(btrim(p_first),'') is null or nullif(btrim(p_last),'') is null
    or length(p_first)>80 or length(p_last)>80 then
    raise exception 'Enter a first and last name.';
  end if;
  insert into public.people(membership_id,first_name,last_name,membership_role,account_eligible)
  values(p_membership,btrim(p_first),btrim(p_last),p_relationship,p_eligible)
  returning id into person_id;
  perform public.save_directory_member_access(person_id,p_level,p_grant,'{}');
end;
$$;

-- Social rounds are handled by the Pro Shop so it can verify the limited golf benefit.
create function lgcc_private.guard_golf_membership_level()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  person_id uuid;
  tier text;
begin
  if tg_table_name='golf_guest_requests' then person_id:=new.host_id;
  else person_id:=new.person_id;
  end if;
  if person_id is null then return new; end if;

  select lgcc_private.normalized_membership_level(m.membership_type) into tier
  from public.people p join public.memberships m on m.id=p.membership_id where p.id=person_id;

  if tier='dining' then
    raise exception 'Dining Membership does not include member golf access.' using errcode='42501';
  end if;
  if tier='social' and (
    tg_table_name='golf_guest_requests'
    or not lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'],'pro_shop')
  ) then
    raise exception 'Please arrange Social Membership rounds through the Pro Shop.' using errcode='42501';
  end if;
  return new;
end;
$$;
create trigger guard_golf_membership_level
before insert on public.golf_checkins
for each row execute function lgcc_private.guard_golf_membership_level();

create trigger guard_golf_guest_membership_level
before insert on public.golf_guest_requests
for each row execute function lgcc_private.guard_golf_membership_level();

revoke all on function lgcc_private.normalized_membership_level(text),lgcc_private.directory_admin_permissions(),
  lgcc_private.guard_golf_membership_level() from public,anon,authenticated;
revoke all on function public.get_directory_member_access(uuid),public.save_directory_member_access(uuid,text,text[],text[]),
  public.add_directory_member(uuid,text,text,text,boolean,text,text[]) from public,anon;
grant execute on function public.get_directory_member_access(uuid),public.save_directory_member_access(uuid,text,text[],text[]),
  public.add_directory_member(uuid,text,text,text,boolean,text,text[]) to authenticated;

CREATE OR REPLACE FUNCTION public.find_golf_players(p_search text)
 RETURNS TABLE(id uuid, name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.id, concat_ws(' ',p.first_name,p.last_name)
  from public.people p join public.memberships m on m.id=p.membership_id and m.active
  where (lgcc_private.is_member() or lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'],'pro_shop'))
    and lgcc_private.normalized_membership_level(m.membership_type) <> 'dining'
    and (lgcc_private.normalized_membership_level(m.membership_type) <> 'social'
      or lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'],'pro_shop'))
    and length(btrim(p_search)) between 2 and 80 and p.active and p.account_eligible and p.account_status <> 'disabled' and p.account_status <> 'locked'
    and strpos(lower(concat_ws(' ',p.first_name,p.last_name)),lower(btrim(p_search)))>0
    and not exists(select 1 from public.golf_checkins c where c.person_id=p.id and c.ended_at is null and c.played_on=(now() at time zone 'America/Chicago')::date)
  order by p.last_name,p.first_name,p.id limit 8
$function$;
