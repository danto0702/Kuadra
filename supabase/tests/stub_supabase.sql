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
-- Columnas de Auth que Kuadra solo LEE (etapa 8).
alter table auth.users add column if not exists email text;
alter table auth.users add column if not exists email_confirmed_at timestamptz;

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

-- Storage minimo (en Supabase real ya existe). El migrador es dueno de objects para poder crear
-- politicas, como el rol de migraciones real.
create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key, name text not null, public boolean not null default false,
  file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text not null,
  owner uuid,
  unique (bucket_id, name));
create or replace function storage.foldername(name text) returns text[]
language sql immutable as $$
  select (string_to_array(name, '/'))[1 : array_length(string_to_array(name, '/'), 1) - 1]
$$;
alter table storage.objects enable row level security;
alter table storage.objects owner to kuadra_migrador;
grant usage on schema storage to anon, authenticated, service_role, kuadra_migrador;
grant select, insert, update, delete on storage.objects to authenticated, service_role;
grant select, insert on storage.buckets to kuadra_migrador;
grant execute on function storage.foldername(text) to public;
