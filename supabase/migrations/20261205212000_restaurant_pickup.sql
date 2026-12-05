create table public.restaurant_pickup_orders (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  person_id uuid not null references public.people(id),
  customer_name text not null,
  membership_number text not null,
  items jsonb not null,
  total_cents integer not null check (total_cents >= 0),
  status text not null default 'placed' check (status in ('placed','preparing','ready','picked_up','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  unique (person_id, request_id)
);

create index restaurant_pickup_queue_idx on public.restaurant_pickup_orders (status, created_at);
create index restaurant_pickup_member_idx on public.restaurant_pickup_orders (person_id, created_at desc);
alter table public.restaurant_pickup_orders enable row level security;
revoke all on public.restaurant_pickup_orders from public, anon, authenticated;
grant select on public.restaurant_pickup_orders to authenticated;

create policy restaurant_pickup_read on public.restaurant_pickup_orders for select to authenticated using (
  lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'], 'restaurant')
  or (
    lgcc_private.is_member() and exists (
      select 1 from public.people p where p.id = person_id and p.user_id = (select auth.uid())
    )
  )
);

create function lgcc_private.place_restaurant_pickup(p_request uuid, p_items jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  customer record;
  order_id uuid;
  lines jsonb;
  total integer;
  quantity integer;
begin
  if (select auth.uid()) is null or not lgcc_private.is_member() then
    raise exception 'An active membership is required.';
  end if;

  select p.id, concat_ws(' ', p.first_name, p.last_name) as customer_name, m.membership_number
  into strict customer
  from public.people p join public.memberships m on m.id = p.membership_id
  where p.user_id = (select auth.uid()) and p.active and p.account_eligible and p.account_status = 'active' and m.active;

  select id into order_id from public.restaurant_pickup_orders
  where person_id = customer.id and request_id = p_request;
  if found then return order_id; end if;

  if not exists (select 1 from public.facility_status where facility = 'restaurant' and status = 'open') then
    raise exception 'Pickup ordering is closed.';
  end if;

  if p_request is null or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Choose at least one menu item.';
  end if;
  if jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'Choose 1–20 different menu items.';
  end if;

  with requested as (
    select * from jsonb_to_recordset(p_items) as r(id uuid, quantity integer, price_cents integer)
  ), verified as (
    select m.id, m.name, r.quantity, round(m.price * 100)::integer as price_cents
    from requested r join public.restaurant_menu m on m.id = r.id
    where m.available and m.published and m.price between 0 and 10000
      and r.quantity between 1 and 20 and r.price_cents = round(m.price * 100)
    group by m.id, m.name, m.price, r.quantity
    having count(*) = 1
  )
  select jsonb_agg(to_jsonb(verified) order by name, id),
         sum(verified.quantity * price_cents), sum(verified.quantity)
  into lines, total, quantity
  from verified;

  if lines is null or jsonb_array_length(lines) <> jsonb_array_length(p_items)
    or (select count(distinct item->>'id') from jsonb_array_elements(lines) item) <> jsonb_array_length(lines) then
    raise exception 'The menu changed or an item is unavailable. Refresh the menu and review your cart.';
  end if;
  if quantity > 30 then raise exception 'Orders are limited to 30 items.'; end if;

  insert into public.restaurant_pickup_orders (request_id,person_id,customer_name,membership_number,items,total_cents)
  values (p_request,customer.id,customer.customer_name,customer.membership_number,lines,total)
  on conflict (person_id, request_id) do nothing returning id into order_id;
  if order_id is null then
    select id into strict order_id from public.restaurant_pickup_orders
    where person_id = customer.id and request_id = p_request;
  end if;
  return order_id;
end;
$$;

create function lgcc_private.advance_restaurant_pickup(p_order uuid, p_expected text, p_next text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null
    or not lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'], 'restaurant') then
    raise exception 'Restaurant staff access is required.';
  end if;
  if not coalesce(
    (p_expected = 'placed' and p_next in ('preparing','cancelled')) or
    (p_expected = 'preparing' and p_next in ('ready','cancelled')) or
    (p_expected = 'ready' and p_next in ('picked_up','cancelled')), false
  ) then
    raise exception 'That order status change is unavailable.';
  end if;
  update public.restaurant_pickup_orders set status = p_next, updated_at = statement_timestamp(), updated_by = (select auth.uid())
  where id = p_order and status = p_expected;
  return found;
end;
$$;

create function public.place_restaurant_pickup(p_request uuid, p_items jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select lgcc_private.place_restaurant_pickup(p_request, p_items)
$$;

create function public.advance_restaurant_pickup(p_order uuid, p_expected text, p_next text)
returns boolean language sql security invoker set search_path = '' as $$
  select lgcc_private.advance_restaurant_pickup(p_order, p_expected, p_next)
$$;

revoke all on function lgcc_private.place_restaurant_pickup(uuid,jsonb), public.place_restaurant_pickup(uuid,jsonb),
  lgcc_private.advance_restaurant_pickup(uuid,text,text), public.advance_restaurant_pickup(uuid,text,text) from public, anon;
grant execute on function lgcc_private.place_restaurant_pickup(uuid,jsonb), public.place_restaurant_pickup(uuid,jsonb),
  lgcc_private.advance_restaurant_pickup(uuid,text,text), public.advance_restaurant_pickup(uuid,text,text) to authenticated;
