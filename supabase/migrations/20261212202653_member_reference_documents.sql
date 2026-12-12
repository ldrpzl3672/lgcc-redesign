create table lgcc_private.member_reference_documents (
  slug text primary key check (slug in ('bylaws','handbook')),
  body jsonb not null
);
alter table lgcc_private.member_reference_documents enable row level security;
revoke all on lgcc_private.member_reference_documents from public,anon,authenticated;

create function public.read_member_reference_document(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select d.body from lgcc_private.member_reference_documents d
  where d.slug=p_slug and auth.uid() is not null and lgcc_private.is_member();
$$;
revoke all on function public.read_member_reference_document(text) from public,anon;
grant execute on function public.read_member_reference_document(text) to authenticated;
