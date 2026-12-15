alter table public.facility_status
  drop constraint facility_status_facility_check,
  drop constraint facility_status_check,
  drop constraint facility_status_check1,
  add constraint facility_status_facility_check
    check (facility in ('course', 'conditions', 'driving_range', 'pro_shop', 'pool', 'restaurant')),
  add constraint facility_status_check
    check (
      (facility in ('course', 'conditions', 'driving_range', 'pro_shop') and department_key = 'pro_shop')
      or (facility = 'pool' and department_key = 'pool')
      or (facility = 'restaurant' and department_key = 'restaurant')
    ),
  add constraint facility_status_check1
    check (
      (facility = 'course' and status in ('unknown', 'open', 'closed', 'holes_closed', 'fog_delay', 'lightning'))
      or (facility = 'conditions' and status in ('unknown', '90_degree', 'rough_only', 'cart_path_only'))
      or (facility in ('pool', 'restaurant') and status in ('unknown', 'open', 'closed'))
      or (facility in ('driving_range', 'pro_shop') and status in ('open', 'closed'))
    );

insert into public.facility_status (facility, department_key, status)
values ('pro_shop', 'pro_shop', 'closed')
on conflict (facility) do nothing;
