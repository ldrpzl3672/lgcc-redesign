create table public.staff_access_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  first_name text not null check (length(first_name) between 1 and 80),
  last_name text not null check (length(last_name) between 1 and 80),
  email text not null,
  department_key text not null references public.departments(key)
    check (department_key in ('pro_shop','restaurant','pool','lga')),
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  note text,
  reviewed_by uuid references auth.users(id),
  created_at timestamptz not null default statement_timestamp(),
  reviewed_at timestamptz
);
create unique index one_pending_staff_request on public.staff_access_requests(user_id,department_key) where status='pending';
alter table public.staff_access_requests enable row level security;
revoke all on public.staff_access_requests from public,anon,authenticated;
grant select on public.staff_access_requests to authenticated;
create policy staff_request_read on public.staff_access_requests for select to authenticated
  using (user_id=(select auth.uid()) or lgcc_private.has_role(array['super_admin']));

create function lgcc_private.request_staff_access(p_first text,p_last text,p_department text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  applicant_email text;
  request_id uuid;
begin
  if (select auth.uid()) is null then raise exception 'Sign in before requesting staff access.'; end if;
  select email into applicant_email from auth.users where id=(select auth.uid()) and email_confirmed_at is not null;
  if applicant_email is null then raise exception 'Verify your email before requesting staff access.'; end if;
  if p_department is null or p_department not in ('pro_shop','restaurant','pool','lga') then
    raise exception 'Choose a staff department.';
  end if;

  if lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'],p_department) then
    raise exception 'This login already has access to that department.';
  end if;

  insert into public.staff_access_requests(user_id,first_name,last_name,email,department_key)
  values((select auth.uid()),btrim(p_first),btrim(p_last),applicant_email,p_department)
  on conflict (user_id,department_key) where status='pending' do nothing
  returning id into request_id;
  if request_id is null then
    select id into request_id from public.staff_access_requests where user_id=(select auth.uid()) and department_key=p_department and status='pending';
  end if;
  return request_id;
end;
$$;

create function lgcc_private.review_staff_access(p_id uuid,p_approve boolean,p_note text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  request public.staff_access_requests%rowtype;
  person public.people%rowtype;
begin
  if (select auth.uid()) is null or not lgcc_private.has_role(array['super_admin']) then
    raise exception 'Super administrator access is required.';
  end if;
  if p_approve is null or length(coalesce(p_note,''))>500 then raise exception 'Choose a decision and keep notes to 500 characters.'; end if;
  select * into request from public.staff_access_requests where id=p_id and status='pending' for update;
  if not found then return false; end if;
  if p_approve then
    -- Lock this identity so simultaneous reviews for different departments cannot create two profiles.
    perform 1 from auth.users where id=request.user_id and email=request.email and email_confirmed_at is not null for update;
    if not found then raise exception 'The applicant’s verified email changed. Ask for a new request.'; end if;
    select * into person from public.people where user_id=request.user_id for update;
    if not found then
      insert into public.people(user_id,first_name,last_name,account_status)
      values(request.user_id,request.first_name,request.last_name,'active')
      returning * into person;
    elsif not person.active or not person.account_eligible or person.account_status<>'active' then
      raise exception 'Resolve this account’s status before granting access.';
    end if;
    perform public.set_staff_permission(person.id,'department_staff',request.department_key,true);
  end if;
  update public.staff_access_requests set status=case when p_approve then 'approved' else 'declined' end,
    note=nullif(btrim(p_note),''),reviewed_by=(select auth.uid()),reviewed_at=statement_timestamp() where id=p_id;
  return true;
end;
$$;

create function public.request_staff_access(p_first text,p_last text,p_department text)
returns uuid language sql security invoker set search_path = '' as $$
  select lgcc_private.request_staff_access(p_first,p_last,p_department)
$$;

create function public.review_staff_access(p_id uuid,p_approve boolean,p_note text)
returns boolean language sql security invoker set search_path = '' as $$
  select lgcc_private.review_staff_access(p_id,p_approve,p_note)
$$;

revoke all on function public.request_staff_access(text,text,text),lgcc_private.request_staff_access(text,text,text),
  public.review_staff_access(uuid,boolean,text),lgcc_private.review_staff_access(uuid,boolean,text) from public,anon;
grant execute on function public.request_staff_access(text,text,text),lgcc_private.request_staff_access(text,text,text),
  public.review_staff_access(uuid,boolean,text),lgcc_private.review_staff_access(uuid,boolean,text) to authenticated;
