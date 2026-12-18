create function lgcc_private.delete_member_message_group(p_group uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not lgcc_private.is_member() then
    raise exception 'Active membership is required.' using errcode = '42501';
  end if;

  delete from lgcc_private.message_groups g
  using public.people p
  where g.id = p_group and g.owner_id = p.id and p.user_id = auth.uid()
    and p.active and p.account_status = 'active';
  if not found then
    raise exception 'Only the group owner can delete an existing group.' using errcode = '42501';
  end if;
end;
$$;

create function public.delete_member_message_group(p_group uuid)
returns void language sql security invoker set search_path = ''
as $$ select lgcc_private.delete_member_message_group(p_group); $$;

revoke all on function lgcc_private.delete_member_message_group(uuid),
  public.delete_member_message_group(uuid) from public, anon, authenticated;
grant execute on function lgcc_private.delete_member_message_group(uuid),
  public.delete_member_message_group(uuid) to authenticated;
