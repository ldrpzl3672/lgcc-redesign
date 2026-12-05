create function lgcc_private.can_extend_member_scorecard(p_parent uuid,p_person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and exists (
    select 1 from public.member_golf_scorecards card join public.people person on person.id=card.person_id
    where card.id=p_parent and card.person_id=p_person and card.submitted and person.user_id=(select auth.uid())
  )
$$;

revoke all on function lgcc_private.can_extend_member_scorecard(uuid,uuid) from public,anon;
grant execute on function lgcc_private.can_extend_member_scorecard(uuid,uuid) to authenticated;

alter policy member_golf_start on public.member_golf_scorecards with check (
  lgcc_private.is_member()
  and exists (select 1 from public.people p where p.id=person_id and p.user_id=(select auth.uid()))
  and (parent_id is null or lgcc_private.can_extend_member_scorecard(parent_id,person_id))
);
