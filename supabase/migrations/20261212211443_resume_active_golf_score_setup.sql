create function public.active_golf_scoring_group() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',g.id,'hasGuests',bool_or(c.guest_name is not null),
    'players',jsonb_agg(jsonb_build_object('id',c.id,'name',coalesce(c.guest_name,concat_ws(' ',p.first_name,p.last_name)))
      order by (c.person_id=g.host_id) desc nulls last,c.created_at,c.id))
  from public.golf_playing_groups g
  join public.people host on host.id=g.host_id
  join public.golf_checkins active on active.playing_group_id=g.id and active.person_id=host.id and active.ended_at is null
  join public.golf_checkins c on c.playing_group_id=g.id
  left join public.people p on p.id=c.person_id
  where host.user_id=auth.uid() and lgcc_private.is_member()
    and g.played_on=(now() at time zone 'America/Chicago')::date
  group by g.id;
$$;
revoke all on function public.active_golf_scoring_group() from public,anon;
grant execute on function public.active_golf_scoring_group() to authenticated;
