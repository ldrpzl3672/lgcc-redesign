create function lgcc_private.import_membership_roster(p_rows jsonb,p_expected jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  input jsonb;
  result_row jsonb;
  plan jsonb:='[]';
  membership public.memberships%rowtype;
  existing_role text;
  existing_people integer;
  existing_households integer;
  row_number integer:=1;
  number text;
  given_name text;
  family_name text;
  household text;
  member_role text;
  row_key text;
  household_key text;
  seen_people jsonb:='{}';
  known_households jsonb:='{}';
  primaries jsonb:='{}';
  action text;
  household_action text;
  detail text;
begin
  if (select auth.uid()) is null or not lgcc_private.has_role(array['super_admin','club_office']) then
    raise exception 'Membership office access is required.';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Choose a valid roster file.'; end if;
  if jsonb_array_length(p_rows) not between 1 and 250 then raise exception 'Supply 1–250 people per import.'; end if;

  if p_expected is not null then
    lock table public.memberships,public.people in share row exclusive mode;
  end if;
  for input in select value from jsonb_array_elements(p_rows) loop
    row_number:=row_number+1;
    number:=btrim(coalesce(input->>'membership_number',''));
    given_name:=btrim(coalesce(input->>'first_name',''));
    family_name:=btrim(coalesce(input->>'last_name',''));
    member_role:=lower(btrim(coalesce(input->>'membership_role','')));
    household:=btrim(coalesce(input->>'household_name',''));
    household_key:=lower(number);
    row_key:=jsonb_build_array(household_key,lower(given_name),lower(family_name))::text;
    action:='add';
    household_action:='existing';
    detail:=null;

    if length(number) not between 1 and 40 or length(given_name) not between 1 and 80
      or length(family_name) not between 1 and 80 or length(household)>100
      or member_role not in ('primary','spouse','dependent','other') then
      detail:='Check the member number, names and household role.';
    elsif seen_people ? row_key then
      detail:='This person appears twice in the file.';
    elsif known_households ? household_key and known_households->>household_key is distinct from number then
      detail:='Use the same spelling for this member number throughout the file.';
    elsif household<>'' and exists(select 1 from jsonb_array_elements(p_rows) other
      where lower(btrim(other->>'membership_number'))=household_key
        and nullif(btrim(other->>'household_name'),'') is not null and btrim(other->>'household_name')<>household) then
      detail:='Use one household name per member number.';
    else
      select count(*) into existing_households from public.memberships m where lower(m.membership_number)=household_key;
      if existing_households>1 then
        detail:='Multiple existing households match this number. Resolve them before importing.';
      else
        select * into membership from public.memberships m where lower(m.membership_number)=household_key;
        if membership.id is null then
          household_action:=case when known_households ? household_key then 'planned' else 'new' end;
        elsif not membership.active then
          detail:='This household is inactive. Review it before importing.';
        elsif membership.membership_number<>number then
          detail:='Use the existing member number exactly as it appears in LGCC.';
        else
          select count(*),min(p.membership_role) into existing_people,existing_role from public.people p
          where p.membership_id=membership.id and lower(btrim(p.first_name))=lower(given_name) and lower(btrim(p.last_name))=lower(family_name);
          if existing_people>1 then
            detail:='Multiple people in this household match the supplied name.';
          elsif existing_people=1 then
            if existing_role=member_role then
              action:='keep';
              detail:='Already in this household.';
            else detail:='This person already has a different household role.';
            end if;
          end if;
        end if;
        if action='add' and detail is null and member_role='primary' then
          if primaries ? household_key or exists (
            select 1 from public.people p where p.membership_id=membership.id and p.membership_role='primary' and p.active
          ) then detail:='This household already has a primary member.';
          end if;
        end if;
      end if;
    end if;

    if action='add' and detail is not null then action:='fix'; end if;
    if action<>'fix' then
      known_households:=known_households||jsonb_build_object(household_key,number);
      seen_people:=seen_people||jsonb_build_object(row_key,true);
      if member_role='primary' then primaries:=primaries||jsonb_build_object(household_key,true); end if;
    end if;
    plan:=plan||jsonb_build_array(jsonb_build_object('row',row_number,'number',number,'first',given_name,'last',family_name,
      'role',member_role,'household',household,'household_action',household_action,'action',action,'detail',detail));
  end loop;

  if p_expected is null then return plan; end if;
  if plan is distinct from p_expected then raise exception 'The roster changed after preview. Review it again before importing.'; end if;
  if exists(select 1 from jsonb_array_elements(plan) r where r->>'action'='fix') then
    raise exception 'Correct the flagged rows before importing.';
  end if;
  for result_row in select value from jsonb_array_elements(plan) where value->>'action'='add' loop
    select * into membership from public.memberships m where m.membership_number=result_row->>'number';
    if membership.id is null then
      insert into public.memberships(membership_number,household_name)
      values(result_row->>'number',coalesce(
        (select line->>'household' from jsonb_array_elements(plan) line
          where line->>'number'=result_row->>'number' and line->>'household'<>'' limit 1),
        result_row->>'last'
      ))
      returning * into membership;
    end if;
    insert into public.people(membership_id,first_name,last_name,membership_role)
    values(membership.id,result_row->>'first',result_row->>'last',result_row->>'role');
  end loop;
  return plan;
end;
$$;

create function public.import_membership_roster(p_rows jsonb,p_expected jsonb default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select lgcc_private.import_membership_roster(p_rows,p_expected)
$$;
revoke all on function public.import_membership_roster(jsonb,jsonb),lgcc_private.import_membership_roster(jsonb,jsonb) from public,anon;
grant execute on function public.import_membership_roster(jsonb,jsonb),lgcc_private.import_membership_roster(jsonb,jsonb) to authenticated;
