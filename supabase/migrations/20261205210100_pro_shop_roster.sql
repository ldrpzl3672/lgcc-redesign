create function lgcc_private.pro_shop_roster()
returns table (id uuid, first_name text, last_name text, eligible boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.first_name, p.last_name, p.active and coalesce(m.active, false)
  from public.people p
  left join public.memberships m on m.id = p.membership_id
  where (select auth.uid()) is not null
    and lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'], 'pro_shop')
    and (p.membership_id is not null or exists (select 1 from public.golf_checkins g where g.person_id = p.id))
  order by p.last_name, p.first_name, p.id
$$;

revoke all on function lgcc_private.pro_shop_roster() from public, anon;
grant execute on function lgcc_private.pro_shop_roster() to authenticated;

create function public.get_pro_shop_roster()
returns table (id uuid, first_name text, last_name text, eligible boolean)
language sql stable security invoker set search_path = '' as $$
  select * from lgcc_private.pro_shop_roster()
$$;

revoke all on function public.get_pro_shop_roster() from public, anon;
grant execute on function public.get_pro_shop_roster() to authenticated;
