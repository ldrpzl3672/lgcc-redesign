alter table public.facility_status drop constraint facility_status_check1,
  add constraint facility_status_check1 check (
    (facility='course' and status in ('unknown','open','closed','holes_closed','fog_delay','lightning'))
    or (facility='conditions' and status in ('unknown','90_degree','rough_only','cart_path_only'))
    or (facility='pool' and status in ('unknown','open','closed','temporarily_closed'))
    or (facility='restaurant' and status in ('unknown','open','closed'))
    or (facility in ('driving_range','pro_shop') and status in ('open','closed'))
  );

alter table public.course_notices add column department_key text not null default 'pro_shop'
  check (department_key in ('pro_shop','pool'));

alter policy publish_course_notices on public.course_notices with check (
  created_by=(select auth.uid()) and
  lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'],department_key)
);
grant insert (message,department_key) on public.course_notices to authenticated;

create or replace view public.course_alert_feed as
select id,message,created_at,department_key
from public.course_notices where created_at >= now() - interval '24 hours';
