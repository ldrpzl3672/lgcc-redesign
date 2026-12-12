create function public.member_group_roster(p_group uuid,p_people uuid[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  person uuid;
begin
  if auth.uid() is null or not lgcc_private.is_member() or not exists (
    select 1 from lgcc_private.message_groups g join public.people p on p.id=g.owner_id
    where g.id=p_group and p.user_id=auth.uid() and p.active and p.account_status='active'
  ) then raise exception 'Only the group owner can add members.' using errcode='42501'; end if;
  if p_people is not null then
    foreach person in array p_people loop
      perform public.member_group_messages('add',p_group,null,person);
    end loop;
    return '{}'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object('id',p.id,'name',concat_ws(' ',p.first_name,p.last_name))
      order by lower(p.last_name),lower(p.first_name),p.id)
    from public.people p join public.memberships m on m.id=p.membership_id and m.active
    where p.user_id is not null and p.active and p.account_eligible and p.account_status='active'
      and not exists(select 1 from lgcc_private.message_group_members gm where gm.group_id=p_group and gm.person_id=p.id)
  ),'[]'::jsonb);
end;
$$;
revoke all on function public.member_group_roster(uuid,uuid[]) from public,anon;
grant execute on function public.member_group_roster(uuid,uuid[]) to authenticated;
