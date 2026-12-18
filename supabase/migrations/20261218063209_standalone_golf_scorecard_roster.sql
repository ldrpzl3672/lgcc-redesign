create function lgcc_private.scorecard_player_roster()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select jsonb_agg(jsonb_build_object('id',p.id,'name',concat_ws(' ',p.first_name,p.last_name),'last_name',p.last_name)
      order by lower(p.last_name),lower(p.first_name),p.id)
    from public.people p
    join public.memberships m on m.id=p.membership_id and m.active and m.removed_at is null
    where p.active and p.account_eligible and p.account_status not in ('disabled','locked')
      and lgcc_private.normalized_membership_level(m.membership_type) <> 'dining'
  ),'[]'::jsonb)
  where auth.uid() is not null and lgcc_private.is_member()
    and exists (
      select 1 from public.people self join public.memberships m on m.id=self.membership_id
      where self.user_id=auth.uid() and self.active and self.account_eligible and self.account_status='active'
        and m.active and m.removed_at is null
        and lgcc_private.normalized_membership_level(m.membership_type) <> 'dining'
    );
$$;

create function public.scorecard_player_roster()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select lgcc_private.scorecard_player_roster(); $$;

revoke all on function lgcc_private.scorecard_player_roster(), public.scorecard_player_roster() from public, anon, authenticated;
grant execute on function lgcc_private.scorecard_player_roster(), public.scorecard_player_roster() to authenticated;
