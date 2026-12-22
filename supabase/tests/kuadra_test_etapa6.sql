-- Pruebas de la etapa 6: plan de visitas de la ruta y ubicacion de clientes.
-- Mismo mini framework que las otras pruebas; corre en su propia base (ver correr.sh).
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
                      when 'cred' then '55' when 'ses' then '77' when 'pago' then '88' else 'ee' end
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
create function kt.servicio() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'service_role', true);
end $$;
create function kt.root() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'none', true);
end $$;
create function kt.hoy() returns date language sql stable as $$
  select (now() at time zone 'America/Bogota')::date
$$;

-- ---------------------------------------------------------------------------
-- Datos. Usuarios: 1 admin A, 2 admin B, 3 cobrador A1, 4 cobrador A2, 5 supervisor A (ruta 1),
-- 6 bodeguero A. Rutas: 1 (A1) y 2 (A2) de la org A; 3 de la org B. Clientes 1,2,5 (ruta 1; el 1 ya
-- ubicado), 3 (ruta 2), 4 (org B).
-- ---------------------------------------------------------------------------
do $$
declare i int;
begin
  for i in 1..6 loop insert into auth.users (id) values (kt.id('user', i)); end loop;
  insert into kuadra.organizaciones (id, nombre) values (kt.id('org', 1), 'Org A'), (kt.id('org', 2), 'Org B');
  insert into kuadra.perfiles (id, usuario, nombre)
  select kt.id('user', n), 'usuario' || n, 'Persona ' || n from generate_series(1, 6) n;
  insert into kuadra.membresias (org_id, perfil_id, rol)
  select kt.id('org', x.o), kt.id('user', x.u), x.r::kuadra.rol_miembro
    from (values (1, 1, 'admin'), (2, 2, 'admin'), (1, 3, 'cobrador'), (1, 4, 'cobrador'), (1, 5, 'supervisor'),
                 (1, 6, 'bodeguero')) x(o, u, r);
  insert into kuadra.rutas (id, org_id, nombre, cobrador_id) values
    (kt.id('ruta', 1), kt.id('org', 1), 'Ruta 1', kt.id('user', 3)),
    (kt.id('ruta', 2), kt.id('org', 1), 'Ruta 2', kt.id('user', 4)),
    (kt.id('ruta', 3), kt.id('org', 2), 'Ruta B', null);
  insert into kuadra.ruta_supervisores (org_id, ruta_id, perfil_id) values (kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 5));
  insert into kuadra.clientes (id, org_id, ruta_id, nombre, lat, lng) values
    (kt.id('cli', 1), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 1', 4.6, -74.08),
    (kt.id('cli', 2), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 2', null, null),
    (kt.id('cli', 3), kt.id('org', 1), kt.id('ruta', 2), 'Cliente 3', null, null),
    (kt.id('cli', 4), kt.id('org', 2), kt.id('ruta', 3), 'Cliente B', null, null),
    (kt.id('cli', 5), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 5', null, null);
end $$;

create function kt.plan(p_orden int[], p_base jsonb default null, p_sel jsonb default null) returns jsonb
language sql as $$
  select jsonb_build_object('orden', coalesce((select jsonb_agg(kt.id('cli', n) order by o)
                                                 from unnest(p_orden) with ordinality x(n, o)), '[]'::jsonb),
                            'base', p_base, 'circuito', false, 'seleccion', p_sel)
$$;
create function kt.guardar(p_ruta int, p_plan jsonb, p_en timestamptz default now() - interval '1 minute')
returns jsonb language sql as $$
  select kuadra.guardar_plan_ruta(jsonb_build_object('ruta_id', kt.id('ruta', p_ruta), 'plan', p_plan, 'cliente_en', p_en))
$$;
create function kt.ruta(p_ruta int) returns kuadra.rutas language sql security definer as $$
  select * from kuadra.rutas where id = kt.id('ruta', p_ruta)
$$;
create function kt.auditados(p_accion text) returns bigint language sql security definer as $$
  select count(*) from kuadra.auditoria where accion = p_accion
$$;

-- (A) permisos de guardar_plan_ruta
do $$
declare v jsonb;
begin
  perform kt.como(3);
  v := kt.guardar(1, kt.plan(array[2, 1]), now() - interval '50 minutes');
  perform kt.afirma((v ->> 'guardado')::boolean and v -> 'plan' = kt.plan(array[2, 1]),
                    '(A) el cobrador asignado guarda el orden de su ruta');
  perform kt.como(5);
  perform kt.afirma((kt.guardar(1, kt.plan(array[1, 2]), now() - interval '40 minutes') ->> 'guardado')::boolean,
                    '(A) el supervisor guarda en su ruta');
  perform kt.falla('select kt.guardar(2, kt.plan(array[3]))', 'no disponible', '(A) el supervisor no toca rutas ajenas');
  perform kt.como(1);
  perform kt.afirma((kt.guardar(2, kt.plan(array[3])) ->> 'guardado')::boolean, '(A) el admin guarda en cualquier ruta suya');
  perform kt.como(4);
  perform kt.falla('select kt.guardar(1, kt.plan(array[1]))', 'no disponible', '(A) otro cobrador no guarda');
  perform kt.como(6);
  perform kt.falla('select kt.guardar(1, kt.plan(array[1]))', 'no disponible', '(A) el bodeguero no guarda');
  perform kt.como(2);
  perform kt.falla('select kt.guardar(1, kt.plan(array[1]))', 'no disponible', '(A) otra organizacion no guarda');
  perform kt.anon();
  perform kt.falla(format('select kuadra.guardar_plan_ruta(%L::jsonb)', '{}'), 'permission denied', '(A) anon no ejecuta');
  perform kt.falla(format('select kuadra.fijar_ubicacion_cliente(%L, 1, 1)', kt.id('cli', 2)), 'permission denied', '(A) anon no ubica');
  perform kt.como(1);
  perform kt.falla(format('select kuadra.ids_de_plan(%L::jsonb, %L, %L, %L)', '[]', kt.id('org', 1), kt.id('ruta', 1), 'x'),
                   'permission denied', '(A) la funcion interna no se llama desde la API');
end $$;

-- (B) validacion, ids ajenos y normalizacion
do $$
declare v jsonb; base jsonb := '{"nombre":"Oficina","lat":4.6,"lng":-74.1,"extra":"x"}';
begin
  perform kt.como(3);
  v := kt.guardar(1, kt.plan(array[4, 2, 3, 1], base,
                  jsonb_build_object('fecha', kt.hoy(), 'incluidos', jsonb_build_array(kt.id('cli', 3), kt.id('cli', 5)),
                                     'excluidos', jsonb_build_array(kt.id('cli', 4)), 'otra', 1))
                  || '{"desconocida":true}'::jsonb, now() - interval '30 minutes');
  perform kt.afirma(v -> 'plan' -> 'orden' = jsonb_build_array(kt.id('cli', 2), kt.id('cli', 1))
                    and v -> 'plan' -> 'seleccion' -> 'incluidos' = jsonb_build_array(kt.id('cli', 5))
                    and v -> 'plan' -> 'seleccion' -> 'excluidos' = '[]'::jsonb,
                    '(B) se descartan en silencio los ids de otra ruta u organizacion');
  perform kt.afirma(v -> 'plan' -> 'base' = '{"nombre":"Oficina","lat":4.6,"lng":-74.1}'::jsonb
                    and not (v -> 'plan') ? 'desconocida' and not (v -> 'plan' -> 'seleccion') ? 'otra',
                    '(B) solo se guardan las claves conocidas');
  perform kt.falla('select kt.guardar(1, ''[]''::jsonb)', 'objeto', '(B) el plan es un objeto');
  perform kt.falla('select kt.guardar(1, kt.plan(array[1, 1]))', 'repetidos', '(B) sin repetidos');
  perform kt.falla('select kt.guardar(1, ''{"orden":["no-uuid"],"circuito":false}''::jsonb)', 'no valido', '(B) ids validos');
  perform kt.falla('select kt.guardar(1, ''{"circuito":false}''::jsonb)', 'lista', '(B) el orden es obligatorio');
  perform kt.falla('select kt.guardar(1, ''{"orden":[],"circuito":"si"}''::jsonb)', 'circuito', '(B) circuito booleano');
  perform kt.falla('select kt.guardar(1, jsonb_build_object(''circuito'', false, ''orden'', (select jsonb_agg(gen_random_uuid()) from generate_series(1, 2001))))',
                   '2000', '(B) maximo 2000');
  perform kt.falla('select kt.guardar(1, kt.plan(array[1], ''{"nombre":"x","lat":91,"lng":0}''))', 'rango', '(B) latitud en rango');
  perform kt.falla('select kt.guardar(1, kt.plan(array[1], ''{"nombre":"x","lat":0,"lng":181}''))', 'rango', '(B) longitud en rango');
  perform kt.falla(format('select kt.guardar(1, kt.plan(array[1], jsonb_build_object(%L, %L, %L, 0, %L, 0)))', 'nombre', repeat('a', 81), 'lat', 'lng'),
                   '80', '(B) nombre de maximo 80');
  perform kt.falla('select kt.guardar(1, kt.plan(array[1], null, ''{"fecha":"hoy","incluidos":[],"excluidos":[]}''))', 'seleccion', '(B) fecha valida');
  perform kt.falla(format('select kuadra.guardar_plan_ruta(%L::jsonb)', jsonb_build_object('ruta_id', kt.id('ruta', 1), 'plan', kt.plan(array[1]))),
                   'cliente_en', '(B) la hora es obligatoria');
end $$;

-- (C) ultimo en escribir gana, hora futura, idempotencia y auditoria
do $$
declare v jsonb; t timestamptz := now() - interval '10 minutes'; n bigint; a timestamptz;
begin
  perform kt.como(3);
  perform kt.guardar(1, kt.plan(array[1, 2]), t);
  v := kt.guardar(1, kt.plan(array[2, 1]), t - interval '1 minute');
  perform kt.afirma(not (v ->> 'guardado')::boolean and v -> 'plan' = kt.plan(array[1, 2])
                    and (v ->> 'plan_actualizado_en')::timestamptz = t and (kt.ruta(1)).plan_visitas = kt.plan(array[1, 2]),
                    '(C) un cambio mas viejo no pisa y devuelve el del servidor');
  n := kt.auditados('guardar_plan_ruta');
  v := kt.guardar(1, kt.plan(array[1, 2]), t);
  perform kt.afirma((v ->> 'guardado')::boolean and (kt.ruta(1)).plan_actualizado_en = t
                    and kt.auditados('guardar_plan_ruta') = n, '(C) repetir el mismo es idempotente y no duplica auditoria');
  v := kt.guardar(1, kt.plan(array[2, 1]), now() + interval '2 days');
  a := (kt.ruta(1)).plan_actualizado_en;
  perform kt.afirma((v ->> 'guardado')::boolean and a <= now(), '(C) la hora futura se recorta a la del servidor');
  perform kt.afirma(kt.auditados('guardar_plan_ruta') = n + 1, '(C) un cambio real deja una sola fila de auditoria');
  perform kt.root();
  perform kt.afirma(kuadra.verificar_cadena_auditoria(kt.id('org', 1)), '(C) la cadena de auditoria sigue integra');
end $$;

-- (D) sin escritura directa de las columnas
do $$
begin
  perform kt.como(1);
  perform kt.falla(format('update kuadra.rutas set plan_visitas = %L where id = %L', '{}', kt.id('ruta', 1)),
                   'permission denied', '(D) ni el admin actualiza el plan directo');
  perform kt.falla(format('update kuadra.rutas set plan_actualizado_en = now() where id = %L', kt.id('ruta', 1)),
                   'permission denied', '(D) ni la hora del plan');
  perform kt.falla(format('insert into kuadra.rutas (org_id, nombre, plan_visitas) values (%L, %L, %L)', kt.id('org', 1), 'x', '{}'),
                   'row-level security', '(D) no se crea una ruta con plan');
  perform kt.falla(format('insert into kuadra.rutas (org_id, nombre, plan_actualizado_en) values (%L, %L, now())', kt.id('org', 1), 'x'),
                   'row-level security', '(D) ni con hora del plan');
  insert into kuadra.rutas (org_id, nombre) values (kt.id('org', 1), 'Ruta nueva');
  perform kt.ok('(D) crear una ruta sin plan sigue funcionando');
end $$;

-- (E) descargar_ruta trae el plan
do $$
declare v jsonb;
begin
  perform kt.como(3);
  v := kuadra.descargar_ruta(kt.id('ruta', 1));
  perform kt.afirma(v -> 'ruta' -> 'plan_visitas' = kt.plan(array[2, 1]) and v -> 'ruta' ->> 'plan_actualizado_en' is not null,
                    '(E) descargar_ruta incluye el plan y su hora');
end $$;

-- (F) ubicacion del cliente
do $$
declare n bigint; v_estado text;
begin
  perform kt.como(3);
  perform kuadra.fijar_ubicacion_cliente(kt.id('cli', 2), 4.61, -74.09);
  perform kt.afirma((select lat = 4.61 and lng = -74.09 from kuadra.clientes where id = kt.id('cli', 2)),
                    '(F) el cobrador fija la ubicacion que faltaba');
  n := kt.auditados('fijar_ubicacion_cliente');
  perform kt.afirma(n = 1, '(F) queda auditado');
  perform kuadra.fijar_ubicacion_cliente(kt.id('cli', 2), 4.61, -74.09);
  perform kt.afirma(kt.auditados('fijar_ubicacion_cliente') = n, '(F) repetir las mismas coordenadas no hace nada');
  perform kt.falla(format('select kuadra.fijar_ubicacion_cliente(%L, 4.7, -74.09)', kt.id('cli', 2)),
                   'ya tiene ubicacion', '(F) el cobrador no reubica');
  begin
    perform kuadra.fijar_ubicacion_cliente(kt.id('cli', 1), 4.7, -74.09);
  exception when others then
    get stacked diagnostics v_estado = returned_sqlstate;
  end;
  perform kt.afirma(v_estado = '42501', '(F) reubicar uno que ya venia falla con 42501');
  perform kuadra.fijar_ubicacion_cliente(kt.id('cli', 1), 4.6, -74.08);
  perform kt.ok('(F) mismas coordenadas sobre un cliente ubicado: sin error');
  perform kt.falla(format('select kuadra.fijar_ubicacion_cliente(%L, 4.7, -74.09)', kt.id('cli', 3)),
                   'no disponible', '(F) cliente de otra ruta');
  perform kt.falla(format('select kuadra.fijar_ubicacion_cliente(%L, 91, 0)', kt.id('cli', 5)), 'no es valida', '(F) latitud en rango');
  perform kt.falla(format('select kuadra.fijar_ubicacion_cliente(%L, %L, 0)', kt.id('cli', 5), 'NaN'), 'no es valida', '(F) NaN no entra');
  perform kt.falla(format('select kuadra.fijar_ubicacion_cliente(%L, null, 0)', kt.id('cli', 5)), 'no es valida', '(F) nulos no entran');
  perform kt.como(5);
  perform kuadra.fijar_ubicacion_cliente(kt.id('cli', 2), 4.62, -74.07);
  perform kt.afirma((select lat = 4.62 from kuadra.clientes where id = kt.id('cli', 2)), '(F) el supervisor corrige en su ruta');
  perform kt.falla(format('select kuadra.fijar_ubicacion_cliente(%L, 4.7, -74.09)', kt.id('cli', 3)),
                   'no disponible', '(F) el supervisor no toca rutas ajenas');
  perform kt.como(1);
  perform kuadra.fijar_ubicacion_cliente(kt.id('cli', 1), 4.63, -74.06);
  perform kt.afirma((select lat = 4.63 from kuadra.clientes where id = kt.id('cli', 1)), '(F) el admin corrige');
  perform kt.como(2);
  perform kt.falla(format('select kuadra.fijar_ubicacion_cliente(%L, 4.7, -74.09)', kt.id('cli', 1)),
                   'no disponible', '(F) otra organizacion');
  perform kt.como(6);
  perform kt.falla(format('select kuadra.fijar_ubicacion_cliente(%L, 4.7, -74.09)', kt.id('cli', 5)),
                   'no disponible', '(F) el bodeguero');
  perform kt.root();
  perform kt.afirma(kt.n($q$select count(*) from kuadra.auditoria where accion = 'fijar_ubicacion_cliente' and datos::text like '%4.6%'$q$) = 0,
                    '(F) la auditoria no copia coordenadas');
  perform kt.afirma(kuadra.verificar_cadena_auditoria(kt.id('org', 1)), '(F) la cadena de auditoria sigue integra');
end $$;

-- (G) nada fuera del schema kuadra (el proyecto es compartido con CuentaFacil)
do $$
begin
  perform kt.afirma(kt.n($q$select count(*) from pg_class where relnamespace = 'public'::regnamespace$q$) = 0
                    and kt.n($q$select count(*) from pg_proc where pronamespace = 'public'::regnamespace$q$) = 0,
                    '(G) las migraciones no crean objetos en public');
end $$;

do $$
declare v_faltan text;
begin
  select string_agg(l, ',') into v_faltan
    from unnest(array['A','B','C','D','E','F','G']) l
   where not exists (select 1 from kt.log where nombre like '(' || l || ')%');
  if v_faltan is not null then
    raise exception 'FAIL - casos sin ningun ok: %', v_faltan;
  end if;
  raise notice 'RESUMEN: % comprobaciones ok en 7 casos (etapa 6)', (select count(*) from kt.log);
end $$;
