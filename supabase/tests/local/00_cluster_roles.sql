-- LOCAL TEST HARNESS ONLY. Never run against a real Supabase project.
-- Cluster-level roles, replicating the attributes read from the live project's catalog
-- (rolsuper / rolbypassrls / rolcanlogin / rolinherit).
do $$
begin
  if not exists (select from pg_roles where rolname = 'anon')          then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select from pg_roles where rolname = 'service_role')  then create role service_role nologin bypassrls; end if;
  if not exists (select from pg_roles where rolname = 'authenticator') then create role authenticator login noinherit; end if;
  if not exists (select from pg_roles where rolname = 'postgres')      then create role postgres login createrole createdb bypassrls; end if;
  if not exists (select from pg_roles where rolname = 'supabase_auth_admin')    then create role supabase_auth_admin login noinherit; end if;
  if not exists (select from pg_roles where rolname = 'supabase_storage_admin') then create role supabase_storage_admin login noinherit; end if;
end $$;
grant anon, authenticated, service_role to authenticator;
