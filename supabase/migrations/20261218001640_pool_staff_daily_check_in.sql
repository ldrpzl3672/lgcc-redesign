create table lgcc_private.pool_timekeepers (
  person_id uuid primary key references public.people(id) on delete cascade
);

create table lgcc_private.pool_employees (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,
  name text not null check (length(name) between 1 and 100),
  email text not null,
  active boolean not null default true,
  badge uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);

create table lgcc_private.pool_daily_managers (
  work_date date primary key,
  employee_id uuid not null references lgcc_private.pool_employees(id),
  assigned_by uuid references auth.users(id) on delete set null,
  assigned_at timestamptz not null default now()
);

create table lgcc_private.pool_arrivals (
  work_date date not null,
  employee_id uuid not null references lgcc_private.pool_employees(id),
  checked_in_at timestamptz not null default clock_timestamp(),
  scanned_by uuid references auth.users(id) on delete set null,
  primary key (work_date, employee_id)
);

alter table lgcc_private.pool_timekeepers enable row level security;
alter table lgcc_private.pool_employees enable row level security;
alter table lgcc_private.pool_daily_managers enable row level security;
alter table lgcc_private.pool_arrivals enable row level security;
revoke all on lgcc_private.pool_timekeepers, lgcc_private.pool_employees,
  lgcc_private.pool_daily_managers, lgcc_private.pool_arrivals from public, anon, authenticated;

-- Give the named Pool coordinator timekeeping access through his existing membership.
insert into lgcc_private.pool_timekeepers(person_id)
select p.id from public.people p join public.memberships m on m.id=p.membership_id
where m.membership_number='3462' and p.membership_role='primary'
  and lower(p.first_name)='joey' and lower(p.last_name)='musice'
  and p.active and m.active and m.removed_at is null;

create function lgcc_private.can_admin_pool_timekeeping(actor uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select actor is not null and exists (
    select 1 from public.people p
    left join public.memberships m on m.id=p.membership_id
    where p.user_id=actor and p.active and p.account_eligible and p.account_status='active'
      and (p.membership_id is null or (m.active and m.removed_at is null))
      and (
        exists (select 1 from lgcc_private.pool_timekeepers t where t.person_id=p.id)
        or exists (
          select 1 from public.role_assignments r where r.person_id=p.id and r.active
          and ((r.role in ('super_admin','club_admin') and r.department_key is null)
            or (r.role='department_manager' and r.department_key='pool'))
        )
      )
  );
$$;

create function lgcc_private.pool_timekeeping(action text, work_day date, employee uuid, code uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  today date := (clock_timestamp() at time zone 'America/Chicago')::date;
  requested_day date := coalesce(work_day, today);
  coordinator boolean := lgcc_private.can_admin_pool_timekeeping(actor);
  staff lgcc_private.pool_employees%rowtype;
  arrival lgcc_private.pool_employees%rowtype;
  manager uuid;
  manager_name text;
  scanner boolean;
  recorded_at timestamptz;
  inserted_count integer;
begin
  if actor is null then raise exception 'Sign in first.' using errcode='42501'; end if;
  select * into staff from lgcc_private.pool_employees e where e.user_id=actor and e.active;
  select e.id,e.name into manager,manager_name
  from lgcc_private.pool_daily_managers d
  join lgcc_private.pool_employees e on e.id=d.employee_id and e.active and e.user_id is not null
  where d.work_date=today;
  scanner := coalesce(staff.id=manager,false);

  if action='context' then
    return jsonb_build_object('today',today,'coordinator',coordinator,'manager',scanner,
      'staff_name',staff.name,'badge',staff.badge);
  end if;

  if action='schedule' and coordinator then
    return jsonb_build_object('date',requested_day,'today',today,
      'assigned', (select d.employee_id from lgcc_private.pool_daily_managers d where d.work_date=requested_day),
      'staff',coalesce((
        select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'email',e.email,
          'active',e.active and e.user_id is not null) order by lower(e.name),e.id)
        from lgcc_private.pool_employees e
      ),'[]'::jsonb));
  end if;

  if action='assign' and coordinator then
    if requested_day<today or requested_day>today+366 then
      raise exception 'Choose a date between today and one year from today.';
    end if;
    if employee is null then
      delete from lgcc_private.pool_daily_managers d where d.work_date=requested_day;
    else
      perform 1 from lgcc_private.pool_employees e where e.id=employee and e.active and e.user_id is not null for share;
      if not found then raise exception 'Choose an active pool staff member.'; end if;
      insert into lgcc_private.pool_daily_managers(work_date,employee_id,assigned_by)
      values(requested_day,employee,actor)
      on conflict (work_date) do update set employee_id=excluded.employee_id,
        assigned_by=excluded.assigned_by,assigned_at=now();
    end if;
    return jsonb_build_object('saved',true);
  end if;

  if action='deactivate' and coordinator then
    update lgcc_private.pool_employees e set active=false where e.id=employee and e.active;
    return jsonb_build_object('saved',found);
  end if;

  if action='attendance' and (coordinator or scanner) then
    if not coordinator then requested_day := today; end if;
    return jsonb_build_object('date',requested_day,'manager_name',case when requested_day=today then manager_name end,
      'arrivals',coalesce((
        select jsonb_agg(jsonb_build_object('name',e.name,'at',a.checked_in_at) order by a.checked_in_at)
        from lgcc_private.pool_arrivals a join lgcc_private.pool_employees e on e.id=a.employee_id
        where a.work_date=requested_day
      ),'[]'::jsonb));
  end if;

  if action='check-in' and (coordinator or scanner) then
    if not coordinator then
      -- Lock the daily assignment while recording a scan so a manager change cannot race it.
      perform 1 from lgcc_private.pool_daily_managers d where d.work_date=today and d.employee_id=staff.id for share;
      if not found then raise exception 'You are no longer assigned to scan today.' using errcode='42501'; end if;
      perform 1 from lgcc_private.pool_employees e where e.id=staff.id and e.active and e.user_id=actor for share;
      if not found then raise exception 'Your Pool Staff login is inactive.' using errcode='42501'; end if;
    end if;
    select * into arrival from lgcc_private.pool_employees e
    where e.badge=code and e.active and e.user_id is not null for share;
    if not found then raise exception 'This QR code is not an active Pool Staff badge.'; end if;
    insert into lgcc_private.pool_arrivals(work_date,employee_id,scanned_by)
    values (today,arrival.id,actor) on conflict (work_date,employee_id) do nothing;
    get diagnostics inserted_count=row_count;
    select a.checked_in_at into recorded_at from lgcc_private.pool_arrivals a
    where a.work_date=today and a.employee_id=arrival.id;
    return jsonb_build_object('name',arrival.name,'at',recorded_at,'duplicate',inserted_count=0);
  end if;
  raise exception 'Pool timekeeping access is required.' using errcode='42501';
end;
$$;

create function public.pool_timekeeping(p_action text, p_date date default null,
  p_employee uuid default null, p_code uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select lgcc_private.pool_timekeeping(p_action,p_date,p_employee,p_code); $$;

create function public.can_create_pool_staff(p_actor uuid)
returns boolean language sql stable security invoker set search_path = ''
as $$ select lgcc_private.can_admin_pool_timekeeping(p_actor); $$;

create function public.register_pool_staff(p_user uuid,p_name text,p_email text)
returns void language sql security invoker set search_path = ''
as $$
  insert into lgcc_private.pool_employees(user_id,name,email)
  values (p_user,p_name,p_email);
$$;

revoke all on function lgcc_private.can_admin_pool_timekeeping(uuid),
  lgcc_private.pool_timekeeping(text,date,uuid,uuid),
  public.pool_timekeeping(text,date,uuid,uuid), public.can_create_pool_staff(uuid),
  public.register_pool_staff(uuid,text,text) from public, anon, authenticated;
grant execute on function lgcc_private.pool_timekeeping(text,date,uuid,uuid),
  public.pool_timekeeping(text,date,uuid,uuid) to authenticated;
grant usage on schema lgcc_private to service_role;
grant insert on lgcc_private.pool_employees to service_role;
grant execute on function lgcc_private.can_admin_pool_timekeeping(uuid),
  public.can_create_pool_staff(uuid), public.register_pool_staff(uuid,text,text) to service_role;
