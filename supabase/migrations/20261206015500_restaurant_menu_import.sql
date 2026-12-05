create function lgcc_private.import_restaurant_menu(p_rows jsonb,p_expected jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  input jsonb;
  result_row jsonb;
  plan jsonb:='[]';
  existing public.restaurant_menu%rowtype;
  row_number integer:=1;
  item_name text;
  category_name text;
  category_matches integer;
  item_matches integer;
  item_description text;
  entered_price text;
  item_price numeric;
  row_key text;
  seen jsonb:='{}';
  action text;
  detail text;
begin
  if (select auth.uid()) is null or not lgcc_private.has_role(array['super_admin','club_admin','department_manager','department_staff'],'restaurant') then
    raise exception 'Restaurant staff access is required.';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Choose a valid menu file.'; end if;
  if jsonb_array_length(p_rows) not between 1 and 250 then raise exception 'Supply 1–250 items per import.'; end if;
  if p_expected is not null then lock table public.restaurant_menu in share row exclusive mode; end if;

  for input in select value from jsonb_array_elements(p_rows) loop
    row_number:=row_number+1;
    item_name:=btrim(coalesce(input->>'name',''));
    item_description:=btrim(coalesce(input->>'description',''));
    entered_price:=btrim(coalesce(input->>'price',''));
    category_name:=btrim(coalesce(input->>'category',''));
    row_key:=jsonb_build_array(lower(category_name),lower(item_name))::text;
    action:='add';
    detail:=null;
    item_price:=null;

    if length(item_name) not between 1 and 150 or length(category_name) not between 1 and 100
      or length(item_description)>500 then
      detail:='Check the item name, category and description length.';
    elsif entered_price !~ '^[0-9]{1,5}(\.[0-9]{1,2})?$' then
      detail:='Enter a price such as 8.25.';
    elsif seen ? row_key then
      detail:='This item appears twice in the category.';
    else
      item_price:=entered_price::numeric;
      select count(*),min(c.name) into category_matches,category_name from public.restaurant_categories c
        where lower(c.name)=lower(category_name);
      if item_price>10000 then detail:='The price is outside the supported range.';
      elsif category_matches<>1 then detail:='Choose an existing, unambiguous menu category.';
      else
        select count(*) into item_matches from public.restaurant_menu m where m.category=category_name and lower(btrim(m.name))=lower(item_name);
        if item_matches>1 then detail:='Several existing items have this name.';
        elsif item_matches=1 then
          select * into existing from public.restaurant_menu m where m.category=category_name and lower(btrim(m.name))=lower(item_name);
          if item_price is distinct from existing.price or item_description<>btrim(coalesce(existing.description,'')) then
            detail:='This item already exists with a different price or description. Review it in Menu Management.';
          else action:='keep';detail:='Already in the menu.';
          end if;
        end if;
      end if;
    end if;
    if action='add' and detail is not null then action:='fix'; end if;
    if action<>'fix' then seen:=seen||jsonb_build_object(row_key,true); end if;
    plan:=plan||jsonb_build_array(jsonb_build_object('row',row_number,'name',item_name,'category',coalesce(category_name,input->>'category',''),
      'description',item_description,'price',item_price,'action',action,'detail',detail));
  end loop;

  if p_expected is null then return plan; end if;
  if plan is distinct from p_expected then raise exception 'The menu changed after preview. Review it again before importing.'; end if;
  if exists(select 1 from jsonb_array_elements(plan) r where r->>'action'='fix') then raise exception 'Correct the flagged rows before importing.'; end if;
  for result_row in select value from jsonb_array_elements(plan) where value->>'action'='add' loop
    insert into public.restaurant_menu(name,category,description,price,available,published)
      values(result_row->>'name',result_row->>'category',nullif(result_row->>'description',''),(result_row->>'price')::numeric,true,false);
  end loop;
  return plan;
end;
$$;

create function public.import_restaurant_menu(p_rows jsonb,p_expected jsonb default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select lgcc_private.import_restaurant_menu(p_rows,p_expected)
$$;
revoke all on function public.import_restaurant_menu(jsonb,jsonb),lgcc_private.import_restaurant_menu(jsonb,jsonb) from public,anon;
grant execute on function public.import_restaurant_menu(jsonb,jsonb),lgcc_private.import_restaurant_menu(jsonb,jsonb) to authenticated;
