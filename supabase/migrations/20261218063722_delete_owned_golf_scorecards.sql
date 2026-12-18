create function lgcc_private.delete_owned_golf_scorecard(p_card uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  owner_id uuid;
  card_ids uuid[];
begin
  if auth.uid() is null or not lgcc_private.is_member() then
    raise exception 'Active membership is required.' using errcode='42501';
  end if;

  select c.person_id into owner_id
  from public.member_golf_scorecards c
  join public.people p on p.id=c.person_id
  where c.id=p_card and p.user_id=auth.uid()
  for update of c;
  if not found then return false; end if;

  with recursive cards(id) as (
    select p_card
    union
    select child.id from public.member_golf_scorecards child
    join cards parent on child.parent_id=parent.id
    where child.person_id=owner_id
  )
  select array_agg(id) into card_ids from cards;

  delete from public.member_golf_scorecards where id=any(card_ids) and person_id=owner_id;
  delete from public.member_inbox where kind='golf_score' and source_id=any(card_ids);
  return true;
end;
$$;

create function public.delete_owned_golf_scorecard(p_card uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select lgcc_private.delete_owned_golf_scorecard(p_card); $$;

revoke all on function lgcc_private.delete_owned_golf_scorecard(uuid), public.delete_owned_golf_scorecard(uuid)
from public,anon,authenticated;
grant execute on function lgcc_private.delete_owned_golf_scorecard(uuid), public.delete_owned_golf_scorecard(uuid) to authenticated;
