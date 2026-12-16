create table lgcc_private.member_setup_mail (
  membership_id uuid primary key references public.memberships(id) on delete cascade,
  delivery_id uuid not null unique,
  token_hash text not null,
  requested_at timestamptz not null default now(),
  accepted_at timestamptz
);
alter table lgcc_private.member_setup_mail enable row level security;
revoke all on lgcc_private.member_setup_mail from public, anon, authenticated;

create function public.can_send_member_setup_email()
returns boolean language sql stable security definer set search_path='' as $$
  select lgcc_private.has_role(array['super_admin','club_office'])
$$;

create function public.reserve_member_setup_email(p_number text,p_email text,p_hash text,p_delivery uuid,p_resend boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  household uuid;
  current_link lgcc_private.member_logins%rowtype;
  delivery lgcc_private.member_setup_mail%rowtype;
  login_name text;
begin
  if not public.can_send_member_setup_email() then
    raise exception 'Membership office access is required.' using errcode='42501';
  end if;
  select m.id into household from public.memberships m where m.membership_number=p_number and m.active for update;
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
$$;

create function public.accept_member_setup_email(p_delivery uuid)
returns void language sql set search_path='' security definer as $$
  update lgcc_private.member_setup_mail set accepted_at=coalesce(accepted_at,now())
  where delivery_id=p_delivery
$$;

create or replace function public.list_pending_member_setup(p_include_prepared boolean default false)
returns table (number text,email text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.can_send_member_setup_email() then
    raise exception 'Membership office access is required.' using errcode='42501';
  end if;
  return query
    select m.membership_number,l.email
    from lgcc_private.member_logins l
    join public.people p on p.id=l.person_id and p.membership_id=l.membership_id
    join public.memberships m on m.id=l.membership_id
    left join lgcc_private.member_setup_mail d on d.membership_id=l.membership_id and d.token_hash=l.token_hash
    where l.user_id is null and (p_include_prepared or l.expires_at<=now() or
      (d.delivery_id is not null and d.accepted_at is null and d.requested_at>now()-interval '23 hours'))
      and (l.attempt_expires_at is null or l.attempt_expires_at<=now())
      and m.active and p.active and p.account_eligible and p.membership_role='primary'
      and p.account_status='pending'
      and not exists(select 1 from public.people linked where linked.membership_id=m.id and linked.user_id is not null)
    order by m.membership_number;
end;
$$;

revoke all on function public.can_send_member_setup_email(),
  public.reserve_member_setup_email(text,text,text,uuid,boolean) from public,anon;
grant execute on function public.can_send_member_setup_email(),
  public.reserve_member_setup_email(text,text,text,uuid,boolean) to authenticated;
revoke all on function public.accept_member_setup_email(uuid) from public,anon,authenticated;
grant execute on function public.accept_member_setup_email(uuid) to service_role;
