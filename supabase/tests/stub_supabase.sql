-- Stub minimo de Supabase para probar las migraciones de Kuadra en un PostgreSQL local.
-- NO se despliega: en Supabase estos objetos ya existen.
do $$ begin create role anon nologin noinherit; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin noinherit; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin noinherit bypassrls; exception when duplicate_object then null; end $$;
-- Propietario de las migraciones, sin superusuario ni BYPASSRLS (como el rol de migraciones real):
-- asi se ejercita RLS con FORCE sobre el propietario y las funciones SECURITY DEFINER.
do $$ begin create role kuadra_migrador login nosuperuser nobypassrls; exception when duplicate_object then null; end $$;
do $$ begin execute format('grant create on database %I to kuadra_migrador', current_database()); end $$;

create schema if not exists extensions;
do $$ begin
  create extension if not exists pgcrypto schema extensions;
exception when others then raise notice 'pgcrypto no disponible: %', sqlerrm; end $$;
grant usage on schema extensions to anon, authenticated, service_role, kuadra_migrador;

create schema if not exists auth;
create table if not exists auth.users (id uuid primary key);

create or replace function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;

grant usage on schema auth to anon, authenticated, service_role, kuadra_migrador;
grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role, kuadra_migrador;
grant references, select on auth.users to kuadra_migrador;
