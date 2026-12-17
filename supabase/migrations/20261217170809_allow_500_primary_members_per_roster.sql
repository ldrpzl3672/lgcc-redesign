CREATE OR REPLACE FUNCTION public.import_primary_members(p_members jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  entry record;
  imported jsonb := '[]';
begin
  if not lgcc_private.has_role(array['super_admin','club_office']) then
    raise exception 'Membership office access is required.' using errcode='42501';
  end if;
  if jsonb_typeof(p_members) is distinct from 'array' or jsonb_array_length(p_members) not between 1 and 500 then
    raise exception 'Import 1–500 primary members at a time.';
  end if;
  for entry in select value, ordinality from jsonb_array_elements(p_members) with ordinality
  loop
    begin
      imported:=imported||jsonb_build_array(public.create_primary_member(entry.value));
    exception when others then
      raise exception 'Member % (row %): %',coalesce(entry.value->>'number',''),entry.ordinality+1,sqlerrm;
    end;
  end loop;
  return imported;
end;
$function$;
