create or replace function public.member_setup_gmail_config(p_private_key text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  sender_url text;
  private_key text;
begin
  select decrypted_secret into sender_url
    from vault.decrypted_secrets where name = 'lgcc_member_setup_gmail_url';
  if sender_url is null then return null; end if;

  select decrypted_secret into private_key
    from vault.decrypted_secrets where name = 'lgcc_member_setup_gmail_signing_key';

  if private_key is null and p_private_key is not null then
    perform pg_catalog.pg_advisory_xact_lock(431574, 100);
    select decrypted_secret into private_key
      from vault.decrypted_secrets where name = 'lgcc_member_setup_gmail_signing_key';
    if private_key is null then
      perform vault.create_secret(
        p_private_key, 'lgcc_member_setup_gmail_signing_key',
        'Private signing key for LGCC membership invitation delivery'
      );
      private_key := p_private_key;
    end if;
  end if;

  return pg_catalog.jsonb_build_object('url', sender_url, 'key', private_key);
end;
$$;

revoke all on function public.member_setup_gmail_config(text) from public, anon, authenticated;
grant execute on function public.member_setup_gmail_config(text) to service_role;
