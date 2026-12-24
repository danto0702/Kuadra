-- Pruebas de kuadra.sesion_revocada (migracion 20261224001500): respuesta correcta y nada mas al
-- alcance de anon. Mismo mini framework que las otras pruebas; corre en su propia base.
\set ON_ERROR_STOP off
\set VERBOSITY terse
set client_min_messages = notice;

drop schema if exists kt cascade;
create schema kt;
create table kt.log (nombre text not null);
grant usage on schema kt to public;

create function kt.ok(p_nombre text) returns void language plpgsql security definer as $$
begin
  insert into kt.log values (p_nombre);
  raise notice 'ok - %', p_nombre;
end $$;
create function kt.afirma(p_cond boolean, p_nombre text) returns void language plpgsql as $$
begin
  if p_cond is not true then
    raise exception 'FAIL - %', p_nombre;
  end if;
  perform kt.ok(p_nombre);
end $$;
create function kt.falla(p_sql text, p_patron text, p_nombre text) returns void language plpgsql as $$
declare v_msg text; v_ok boolean := false;
begin
  begin
    execute p_sql;
    v_ok := true;
  exception when others then
    v_msg := sqlerrm;
  end;
  if v_ok then
    raise exception 'FAIL - % (se esperaba un error y no ocurrio)', p_nombre;
  end if;
  if v_msg not ilike '%' || p_patron || '%' then
    raise exception 'FAIL - % (error inesperado: %)', p_nombre, v_msg;
  end if;
  perform kt.ok(p_nombre || ' [' || p_patron || ']');
end $$;
create function kt.n(p_sql text) returns bigint language plpgsql as $$
declare v bigint;
begin execute p_sql into v; return v; end $$;
create function kt.id(p_tipo text, p_n int) returns uuid language sql immutable as $$
  select (case p_tipo when 'user' then '11' when 'org' then '22' when 'ruta' then '33' when 'cli' then '44'
                      when 'cred' then '55' when 'ses' then '77' when 'pago' then '88' when 'gasto' then 'aa' when 'mov' then 'bb' when 'ref' then 'cc' when 'psus' then 'dd' when 'abono' then 'ef' when 'grupo' then 'f1' else 'ee' end
          || '000000-0000-0000-0000-' || lpad(p_n::text, 12, '0'))::uuid
$$;
create function kt.como(p_user int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', kt.id('user', p_user), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function kt.anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'anon', true);
end $$;
insert into auth.users (id) values (kt.id('user', 1)), (kt.id('user', 2)) on conflict do nothing;
insert into kuadra.perfiles (id, usuario, nombre) values
  (kt.id('user', 1), 'sesion.uno', 'Uno'), (kt.id('user', 2), 'sesion.dos', 'Dos');
update kuadra.perfiles set sesiones_revocadas_en = '2026-12-20T12:00:00Z' where id = kt.id('user', 1);

-- (A) respuestas, como anon (la app pregunta sin sesion) y como authenticated
do $$ begin
  perform kt.anon();
  perform kt.afirma(kuadra.sesion_revocada(kt.id('user', 1), '2026-12-19T00:00:00Z'), '(A) revocada despues del inicio');
  perform kt.afirma(not kuadra.sesion_revocada(kt.id('user', 1), '2026-12-21T00:00:00Z'), '(A) revocada antes del inicio');
  perform kt.afirma(not kuadra.sesion_revocada(kt.id('user', 1), '2026-12-20T12:00:00Z'), '(A) mismo instante no cuenta');
  perform kt.afirma(not kuadra.sesion_revocada(kt.id('user', 2), '2020-01-01T00:00:00Z'), '(A) nunca revocada');
  perform kt.afirma(not kuadra.sesion_revocada(kt.id('user', 99), '2020-01-01T00:00:00Z'), '(A) perfil inexistente');
  perform kt.afirma(not kuadra.sesion_revocada(null, '2020-01-01T00:00:00Z'), '(A) perfil nulo');
  perform kt.afirma(not kuadra.sesion_revocada(kt.id('user', 1), null), '(A) inicio nulo');
end $$;
do $$ begin
  perform kt.como(2);
  perform kt.afirma(kuadra.sesion_revocada(kt.id('user', 1), '2026-12-19T00:00:00Z'), '(A) authenticated tambien');
end $$;

-- (B) anon no puede ejecutar ni leer nada mas del schema kuadra
do $$ begin
  perform kt.afirma((
    select coalesce(array_agg(p.oid::regprocedure::text order by 1), '{}')
      from pg_proc p where p.pronamespace = 'kuadra'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
  ) = array['kuadra.sesion_revocada(uuid,timestamp with time zone)'], '(B) la unica funcion de anon');
  perform kt.afirma(not exists (
    select 1 from pg_class c
     where c.relnamespace = 'kuadra'::regnamespace and c.relkind in ('r', 'v', 'm', 'f', 'p')
       and (has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate, references, trigger')
            or has_any_column_privilege('anon', c.oid, 'select, insert, update, references'))
  ), '(B) anon sin tablas ni vistas');
  perform kt.afirma(not exists (
    select 1 from pg_class c
     where c.relnamespace = 'kuadra'::regnamespace
       and case when c.relkind = 'S' then has_sequence_privilege('anon', c.oid, 'usage, select, update') else false end
  ), '(B) anon sin secuencias');
  perform kt.afirma(not has_schema_privilege('anon', 'kuadra', 'create'), '(B) anon no crea objetos');
end $$;
do $$ begin
  perform kt.anon();
  perform kt.falla('select * from kuadra.perfiles', 'permission denied', '(C) anon no lee perfiles');
  perform kt.falla('select kuadra.mis_contextos()', 'permission denied', '(C) anon no llama otras funciones');
end $$;

do $$
declare v_faltan text;
begin
  select string_agg(l, ',') into v_faltan
    from unnest(array['A','B','C']) l
   where not exists (select 1 from kt.log where nombre like '(' || l || ')%');
  if v_faltan is not null then
    raise exception 'FAIL - casos sin ningun ok: %', v_faltan;
  end if;
  raise notice 'RESUMEN: % comprobaciones ok en 3 casos (sesion)', (select count(*) from kt.log);
end $$;
