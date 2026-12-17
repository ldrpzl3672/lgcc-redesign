create function public.membership_directory_setup_status(p_ids uuid[])
returns table(membership_id uuid, setup_status text)
language plpgsql stable security definer set search_path to ''
as $$
begin
  if not public.can_send_member_setup_email() then
    raise exception 'Membership office access is required.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 500 then
    raise exception 'Choose up to 500 memberships.';
  end if;

  return query
    select m.id,
      case
        when l.user_id is not null and l.token_hash is null and u.id is not null
          then 'password_set'
        when exists (select 1 from public.people p where p.membership_id = m.id and p.user_id is not null)
          then 'existing_login'
        when d.accepted_at is not null and l.expires_at <= now()
          then 'link_expired'
        when d.accepted_at is not null
          then 'email_sent'
        when l.token_hash is not null and l.expires_at > now()
          then 'link_ready'
        else 'not_sent'
      end
    from public.memberships m
    left join lgcc_private.member_logins l on l.membership_id = m.id
    left join auth.users u on u.id = l.user_id and u.raw_app_meta_data->>'lgcc_membership_setup' = m.id::text
    left join lgcc_private.member_setup_mail d on d.membership_id = m.id and d.token_hash = l.token_hash
    where m.id = any(p_ids);
end
$$;

revoke all on function public.membership_directory_setup_status(uuid[]) from public, anon;
grant execute on function public.membership_directory_setup_status(uuid[]) to authenticated;
