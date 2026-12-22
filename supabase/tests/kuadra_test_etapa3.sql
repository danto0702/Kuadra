-- Pruebas de la etapa 3A de Kuadra: crear_organizacion, mis_contextos, descargar_ruta y control de acceso (PIN).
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
-- Registra n fallos o un exito de un usuario y devuelve el bloqueo vigente.
create function kt.fallar(p_usuario text, p_ip text, p_veces int) returns void language plpgsql as $$
begin
  for i in 1..p_veces loop
    perform kuadra.acceso_registrar(p_usuario, p_ip, false);
  end loop;
end $$;
create function kt.desbloquear(p_usuario text) returns void language plpgsql security definer as $$
begin
  update kuadra.perfiles set bloqueado_hasta = now() - interval '1 second' where usuario = p_usuario;
end $$;

-- ---------------------------------------------------------------------------
-- Datos base
-- ---------------------------------------------------------------------------
do $$
declare i int;
begin
  for i in 1..12 loop
    insert into auth.users (id) values (kt.id('user', i));
  end loop;
  insert into kuadra.organizaciones (id, nombre) values (kt.id('org', 1), 'Org A'), (kt.id('org', 2), 'Org B');
  insert into kuadra.perfiles (id, usuario, nombre) values
    (kt.id('user', 1), 'admin.a', 'Admin A'), (kt.id('user', 2), 'admin.b', 'Admin B'),
    (kt.id('user', 3), 'cobra.a1', 'Cobrador A1'), (kt.id('user', 4), 'cobra.a2', 'Cobrador A2'),
    (kt.id('user', 5), 'super.a', 'Supervisor A'), (kt.id('user', 6), 'bodega.a', 'Bodeguero A'),
    (kt.id('user', 7), 'ocupado', 'Usuario ocupado');
  insert into kuadra.membresias (org_id, perfil_id, rol) values
    (kt.id('org', 1), kt.id('user', 1), 'admin'), (kt.id('org', 2), kt.id('user', 2), 'admin'),
    (kt.id('org', 1), kt.id('user', 3), 'cobrador'), (kt.id('org', 1), kt.id('user', 4), 'cobrador'),
    (kt.id('org', 1), kt.id('user', 5), 'supervisor'), (kt.id('org', 1), kt.id('user', 6), 'bodeguero'),
    (kt.id('org', 2), kt.id('user', 3), 'supervisor');
  insert into kuadra.rutas (id, org_id, nombre, cobrador_id) values
    (kt.id('ruta', 1), kt.id('org', 1), 'Ruta A1', kt.id('user', 3)),
    (kt.id('ruta', 2), kt.id('org', 1), 'Ruta A2', kt.id('user', 4)),
    (kt.id('ruta', 3), kt.id('org', 2), 'Ruta B1', null);
  insert into kuadra.ruta_supervisores (org_id, ruta_id, perfil_id) values (kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 5));
  insert into kuadra.plantillas_credito (org_id, nombre, modalidad, frecuencia, num_cuotas, activa) values
    (kt.id('org', 1), 'Semanal 4', 'cuota_fija', 'semanal', 4, true),
    (kt.id('org', 1), 'Vieja', 'cuota_fija', 'semanal', 4, false),
    (kt.id('org', 2), 'Otra org', 'cuota_fija', 'semanal', 4, true);
  insert into kuadra.clientes (id, org_id, ruta_id, nombre) values
    (kt.id('cli', 1), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 1'),
    (kt.id('cli', 2), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 2'),
    (kt.id('cli', 3), kt.id('org', 1), kt.id('ruta', 2), 'Cliente ruta A2'),
    (kt.id('cli', 4), kt.id('org', 2), kt.id('ruta', 3), 'Cliente B');
  insert into kuadra.sesiones_caja (id, org_id, ruta_id, cobrador_id, fecha, base_inicial) values
    (kt.id('ses', 1), kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 3), kt.hoy(), 50000);
end $$;

-- Desde la etapa 8 crear_organizacion no esta abierta a authenticated: se ejecuta como service_role
-- conservando la identidad (sub) de quien esta "conectado", y se vuelve al rol anterior.
create function kt.crear_org(p_nombre text, p_usuario text, p_persona text) returns uuid language plpgsql as $$
declare v_rol text := current_setting('role'); v uuid;
begin
  perform set_config('role', 'service_role', true);
  v := kuadra.crear_organizacion(p_nombre, p_usuario, p_persona);
  perform set_config('role', v_rol, true);
  return v;
end $$;

-- ---------------------------------------------------------------------------
-- (A) crear_organizacion
-- ---------------------------------------------------------------------------
do $$
declare v_org uuid; v_org2 uuid;
begin
  perform kt.anon();
  perform kt.falla($q$select kuadra.crear_organizacion('X', 'nuevo.uno', 'Nuevo Uno')$q$, 'permission denied', '(A) anon no crea organizaciones');
  perform kt.como(8);
  v_org := kt.crear_org('Mi Negocio', 'Nuevo.Uno', 'Nuevo Uno');
  perform kt.afirma(v_org is not null, '(A) el usuario autenticado crea una organizacion');
  perform kt.afirma((select usuario = 'nuevo.uno' and nombre = 'Nuevo Uno' from kuadra.perfiles where id = kt.id('user', 8)), '(A) se crea el perfil con el usuario normalizado');
  perform kt.afirma((select rol = 'admin' and activo from kuadra.membresias where org_id = v_org and perfil_id = kt.id('user', 8)), '(A) queda como admin de la organizacion');
  perform kt.root();
  perform kt.afirma(kt.n(format('select count(*) from kuadra.auditoria where org_id = %L and accion = ''crear_organizacion'' and actor = %L', v_org, kt.id('user', 8))) = 1, '(A) la creacion queda auditada');
  perform kt.afirma((select creada_por = kt.id('user', 8) from kuadra.organizaciones where id = v_org), '(A) se guarda quien creo la organizacion');
  perform kt.como(8);
  v_org2 := kt.crear_org('Segundo Negocio', 'otro.usuario.ignorado', 'Otro Nombre');
  perform kt.afirma((select usuario = 'nuevo.uno' from kuadra.perfiles where id = kt.id('user', 8)), '(A) con perfil existente se ignora p_usuario');
  perform kt.afirma(v_org2 <> v_org, '(A) un usuario puede crear varias organizaciones');
end $$;

do $$
declare i int;
begin
  perform kt.como(9);
  perform kt.falla($q$select kt.crear_org('X', 'ocupado', 'Alguien')$q$, 'ya esta en uso', '(A) usuario ya usado por otra persona falla');
  perform kt.falla($q$select kt.crear_org('X', 'AB', 'Alguien')$q$, 'usuario debe tener', '(A) usuario con formato invalido falla');
  perform kt.falla($q$select kt.crear_org('  ', 'valido.nine', 'Alguien')$q$, 'nombre de la organizacion', '(A) nombre vacio falla');
  perform kt.afirma(kt.n('select count(*) from kuadra.perfiles where id = kt.id(''user'', 9)') = 0, '(A) un intento fallido no deja perfil huerfano');
  perform kt.root();
  perform kt.afirma(kt.n(format('select count(*) from kuadra.perfiles where id = %L', kt.id('user', 9))) = 0, '(A) (root) sin perfil tras fallos');
  perform kt.como(10);
  for i in 1..5 loop
    perform kt.crear_org('Org ' || i, 'limite.user', 'Limite');
  end loop;
  perform kt.afirma(kt.n('select count(*) from kuadra.membresias where perfil_id = kt.id(''user'', 10)') = 5, '(A) se pueden crear 5 organizaciones');
  perform kt.falla($q$select kt.crear_org('Org 6', 'limite.user', 'Limite')$q$, 'limite de 5', '(A) la sexta organizacion falla con mensaje claro');
end $$;

-- ---------------------------------------------------------------------------
-- (B) mis_contextos
-- ---------------------------------------------------------------------------
do $$
declare v jsonb;
begin
  perform kt.como(3);
  v := kuadra.mis_contextos();
  perform kt.afirma(jsonb_array_length(v) = 2, '(B) el cobrador con dos membresias ve dos contextos');
  perform kt.afirma((select (e -> 'rutas') = jsonb_build_array(jsonb_build_object('id', kt.id('ruta', 1), 'nombre', 'Ruta A1', 'cobrador_id', kt.id('user', 3)))
                       and e ->> 'rol' = 'cobrador' and e ->> 'org_nombre' = 'Org A'
                       and e ? 'config' and e ? 'org_id'
                       from jsonb_array_elements(v) e where e ->> 'org_nombre' = 'Org A'), '(B) el cobrador solo ve su ruta y la forma del contrato');
  perform kt.afirma((select jsonb_array_length(e -> 'rutas') = 0 from jsonb_array_elements(v) e where e ->> 'org_nombre' = 'Org B'), '(B) de supervisor sin rutas asignadas, lista vacia');
  perform kt.como(1);
  perform kt.afirma((select jsonb_array_length(e -> 'rutas') = 2 from jsonb_array_elements(kuadra.mis_contextos()) e), '(B) el admin ve todas las rutas de su organizacion');
  perform kt.como(5);
  perform kt.afirma((select jsonb_array_length(e -> 'rutas') = 1 from jsonb_array_elements(kuadra.mis_contextos()) e), '(B) el supervisor ve solo sus rutas');
  perform kt.como(11);
  perform kt.afirma(kuadra.mis_contextos() = '[]'::jsonb, '(B) sin membresias devuelve lista vacia');
  perform kt.anon();
  perform kt.falla('select kuadra.mis_contextos()', 'permission denied', '(B) anon no ejecuta mis_contextos');
end $$;

-- ---------------------------------------------------------------------------
-- (C) descargar_ruta
-- ---------------------------------------------------------------------------
do $$
declare v jsonb; v_cred uuid;
begin
  perform kt.como(1);
  v_cred := kuadra.crear_credito(jsonb_build_object(
    'id', kt.id('cred', 1), 'org_id', kt.id('org', 1), 'cliente_id', kt.id('cli', 1), 'ruta_id', kt.id('ruta', 1),
    'condiciones', '{"modalidad":"cuota_fija","frecuencia":"semanal","dias_gracia":0}'::jsonb,
    'capital', 18000, 'interes_total', 2000, 'fecha_inicio', kt.hoy() - 30,
    'cuotas', jsonb_build_array(
      jsonb_build_object('numero', 1, 'vencimiento', kt.hoy() - 20, 'valor', 10000),
      jsonb_build_object('numero', 2, 'vencimiento', kt.hoy() + 7, 'valor', 10000))));
  perform kuadra.crear_credito(jsonb_build_object(
    'id', kt.id('cred', 2), 'org_id', kt.id('org', 1), 'cliente_id', kt.id('cli', 3), 'ruta_id', kt.id('ruta', 2),
    'condiciones', '{"modalidad":"cuota_fija","frecuencia":"semanal"}'::jsonb,
    'capital', 5000, 'interes_total', 0, 'fecha_inicio', kt.hoy() - 1,
    'cuotas', jsonb_build_array(jsonb_build_object('numero', 1, 'vencimiento', kt.hoy() + 7, 'valor', 5000))));
  perform kt.root();
  -- pago parcial de 4000 en la sesion abierta
  insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto, synced_at)
  values (kt.id('pago', 1), kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3),
          kt.id('ses', 1), 'efectivo', 4000, now());

  perform kt.como(3);
  v := kuadra.descargar_ruta(kt.id('ruta', 1));
  perform kt.afirma(v ?& array['generado_en', 'ruta', 'org', 'sesion_abierta', 'clientes', 'creditos', 'cuotas', 'plantillas', 'pagos_sesion'], '(C) la respuesta trae todas las claves del contrato');
  perform kt.afirma(v -> 'org' ->> 'zona_horaria' = 'America/Bogota' and v -> 'org' ->> 'nombre' = 'Org A', '(C) incluye la organizacion y su zona horaria');
  perform kt.afirma((v -> 'sesion_abierta' ->> 'base_inicial')::bigint = 50000 and v -> 'sesion_abierta' ->> 'estado' = 'abierta', '(C) incluye la sesion abierta');
  perform kt.afirma(jsonb_array_length(v -> 'clientes') = 2, '(C) solo clientes de la ruta');
  perform kt.afirma(jsonb_array_length(v -> 'creditos') = 1 and (v -> 'creditos' -> 0 ->> 'saldo')::bigint = 16000
                    and (v -> 'creditos' -> 0 ->> 'dias_mora')::int = 20 and v -> 'creditos' -> 0 ->> 'rango_aging' = '16_30', '(C) creditos con saldo, mora y aging');
  perform kt.afirma(jsonb_array_length(v -> 'cuotas') = 2 and (v -> 'cuotas' -> 0 ->> 'saldo')::bigint = 6000
                    and (v -> 'cuotas' -> 0 ->> 'pagado')::bigint = 4000, '(C) cuotas con saldo pendiente y lo pagado');
  perform kt.afirma(jsonb_array_length(v -> 'plantillas') = 1, '(C) solo plantillas activas de la organizacion');
  perform kt.afirma(jsonb_array_length(v -> 'pagos_sesion') = 1 and (v -> 'pagos_sesion' -> 0 ->> 'monto')::bigint = 4000, '(C) pagos de la sesion abierta');
  perform kt.falla(format('select kuadra.descargar_ruta(%L)', kt.id('ruta', 2)), 'Ruta no disponible', '(C) el cobrador no descarga la ruta de otro');
  perform kt.falla(format('select kuadra.descargar_ruta(%L)', kt.id('ruta', 3)), 'Ruta no disponible', '(C) no descarga rutas de otra organizacion');
  perform kt.falla(format('select kuadra.descargar_ruta(%L)', gen_random_uuid()), 'Ruta no disponible', '(C) ruta inexistente falla');
  perform kt.como(1);
  v := kuadra.descargar_ruta(kt.id('ruta', 2));
  perform kt.afirma(v -> 'sesion_abierta' = 'null'::jsonb and jsonb_array_length(v -> 'pagos_sesion') = 0, '(C) sin sesion abierta: null y sin pagos');
  perform kt.como(5);
  perform kt.afirma(jsonb_array_length(kuadra.descargar_ruta(kt.id('ruta', 1)) -> 'clientes') = 2, '(C) el supervisor descarga su ruta');
  perform kt.falla(format('select kuadra.descargar_ruta(%L)', kt.id('ruta', 2)), 'Ruta no disponible', '(C) el supervisor no descarga rutas ajenas');
  perform kt.como(6);
  perform kt.falla(format('select kuadra.descargar_ruta(%L)', kt.id('ruta', 1)), 'Ruta no disponible', '(C) el bodeguero no descarga rutas');
  perform kt.anon();
  perform kt.falla(format('select kuadra.descargar_ruta(%L)', kt.id('ruta', 1)), 'permission denied', '(C) anon no descarga');
end $$;

-- ---------------------------------------------------------------------------
-- (D) intentos de acceso, bloqueos y limite por IP
-- ---------------------------------------------------------------------------
do $$
declare r record; v_h1 timestamptz; v_h2 timestamptz; v_h3 timestamptz;
begin
  -- Permisos
  perform kt.como(3);
  perform kt.falla($q$select * from kuadra.acceso_preparar('cobra.a1', 'ip1')$q$, 'permission denied', '(D) authenticated no ejecuta acceso_preparar');
  perform kt.falla($q$select kuadra.acceso_registrar('cobra.a1', 'ip1', false)$q$, 'permission denied', '(D) authenticated no ejecuta acceso_registrar');
  perform kt.falla('select count(*) from kuadra.intentos_acceso', 'permission denied', '(D) authenticated no lee intentos_acceso');
  perform kt.anon();
  perform kt.falla($q$select * from kuadra.acceso_preparar('cobra.a1', 'ip1')$q$, 'permission denied', '(D) anon no ejecuta acceso_preparar');
  perform kt.falla('select count(*) from kuadra.intentos_acceso', 'permission denied', '(D) anon no lee intentos_acceso');
  perform kt.como(3);
  perform kt.falla('select (pin_intentos_fallidos) from kuadra.perfiles', 'permission denied', '(D) authenticated no lee el contador de fallos');
  perform kt.falla('select bloqueos_consecutivos from kuadra.perfiles', 'permission denied', '(D) authenticated no lee bloqueos consecutivos');

  perform kt.servicio();
  select * into r from kuadra.acceso_preparar('COBRA.A1 ', 'ipx');
  perform kt.afirma(r.perfil_id = kt.id('user', 3) and r.bloqueado_hasta is null and r.limitado_ip = false, '(D) acceso_preparar normaliza el usuario y devuelve el perfil');
  select * into r from kuadra.acceso_preparar('no.existe', 'ipx');
  perform kt.afirma(r.perfil_id is null and r.bloqueado_hasta is null and r.limitado_ip = false, '(D) usuario inexistente: perfil nulo');

  -- 4 fallos no bloquean; el quinto bloquea 15 min
  perform kt.fallar('cobra.a1', 'ip1', 4);
  select * into r from kuadra.acceso_preparar('cobra.a1', 'ip1');
  perform kt.afirma(r.bloqueado_hasta is null, '(D) 4 fallos no bloquean');
  perform kt.root();
  perform kt.afirma((select pin_intentos_fallidos = 4 from kuadra.perfiles where usuario = 'cobra.a1'), '(D) el contador cuenta los fallos');
  perform kt.servicio();
  perform kt.fallar('cobra.a1', 'ip1', 1);
  select * into r from kuadra.acceso_preparar('cobra.a1', 'ip1');
  v_h1 := r.bloqueado_hasta;
  perform kt.afirma(v_h1 > now() + interval '14 minutes' and v_h1 <= now() + interval '15 minutes', '(D) el quinto fallo bloquea 15 minutos');
  -- un fallo estando bloqueado no extiende el bloqueo
  perform kt.fallar('cobra.a1', 'ip1', 1);
  select * into r from kuadra.acceso_preparar('cobra.a1', 'ip1');
  perform kt.afirma(r.bloqueado_hasta = v_h1, '(D) un intento durante el bloqueo no lo extiende');
  -- segundo bloqueo consecutivo: 30 min
  perform kt.root(); perform kt.desbloquear('cobra.a1'); perform kt.servicio();
  perform kt.fallar('cobra.a1', 'ip1', 5);
  select * into r from kuadra.acceso_preparar('cobra.a1', 'ip1');
  v_h2 := r.bloqueado_hasta;
  perform kt.afirma(v_h2 > now() + interval '29 minutes' and v_h2 <= now() + interval '30 minutes', '(D) el segundo bloqueo consecutivo dura 30 minutos');
  perform kt.root(); perform kt.desbloquear('cobra.a1'); perform kt.servicio();
  perform kt.fallar('cobra.a1', 'ip1', 5);
  select * into r from kuadra.acceso_preparar('cobra.a1', 'ip1');
  v_h3 := r.bloqueado_hasta;
  perform kt.afirma(v_h3 > now() + interval '59 minutes' and v_h3 <= now() + interval '60 minutes', '(D) el tercer bloqueo dura 60 minutos');
  -- tope de 24 h
  perform kt.root();
  update kuadra.perfiles set bloqueos_consecutivos = 20, bloqueado_hasta = null, pin_intentos_fallidos = 0 where usuario = 'cobra.a1';
  perform kt.servicio();
  perform kt.fallar('cobra.a1', 'ip1', 5);
  select * into r from kuadra.acceso_preparar('cobra.a1', 'ip1');
  perform kt.afirma(r.bloqueado_hasta > now() + interval '23 hours' and r.bloqueado_hasta <= now() + interval '24 hours', '(D) el bloqueo se topa en 24 horas');
  -- el exito reinicia
  perform kt.root(); perform kt.desbloquear('cobra.a1'); perform kt.servicio();
  perform kt.fallar('cobra.a1', 'ip1', 3);
  perform kuadra.acceso_registrar('cobra.a1', 'ip1', true);
  perform kt.root();
  perform kt.afirma((select pin_intentos_fallidos = 0 and bloqueado_hasta is null and bloqueos_consecutivos = 0 from kuadra.perfiles where usuario = 'cobra.a1'), '(D) el exito reinicia contador y escalada');
  perform kt.servicio();
  perform kt.fallar('cobra.a1', 'ip1', 5);
  select * into r from kuadra.acceso_preparar('cobra.a1', 'ip1');
  perform kt.afirma(r.bloqueado_hasta <= now() + interval '15 minutes', '(D) tras un exito el bloqueo vuelve a 15 minutos');

  -- Usuario inexistente: se registra el intento y no falla
  perform kuadra.acceso_registrar('fantasma', 'ip2', false);
  perform kt.root();
  perform kt.afirma(kt.n('select count(*) from kuadra.intentos_acceso where usuario_normalizado = ''fantasma'' and not exito') = 1, '(D) se registra el intento de un usuario inexistente');

  -- Limite por IP: mas de 30 fallos en 10 minutos
  perform kt.servicio();
  perform kt.fallar('fantasma', 'ip3', 30);
  select * into r from kuadra.acceso_preparar('fantasma', 'ip3');
  perform kt.afirma(r.limitado_ip = false, '(D) 30 fallos de una IP aun no la limitan');
  perform kt.fallar('fantasma', 'ip3', 1);
  select * into r from kuadra.acceso_preparar('fantasma', 'ip3');
  perform kt.afirma(r.limitado_ip = true, '(D) mas de 30 fallos en 10 minutos limitan la IP');
  select * into r from kuadra.acceso_preparar('fantasma', 'ip4');
  perform kt.afirma(r.limitado_ip = false, '(D) otra IP no queda limitada');
  perform kt.root();
  update kuadra.intentos_acceso set creado_en = now() - interval '11 minutes' where ip_hash = 'ip3';
  perform kt.servicio();
  select * into r from kuadra.acceso_preparar('fantasma', 'ip3');
  perform kt.afirma(r.limitado_ip = false, '(D) los fallos de hace mas de 10 minutos no cuentan');
  perform kt.root();
  update kuadra.intentos_acceso set creado_en = now(), exito = true where ip_hash = 'ip3';
  perform kt.servicio();
  select * into r from kuadra.acceso_preparar('fantasma', 'ip3');
  perform kt.afirma(r.limitado_ip = false, '(D) los exitos no cuentan para el limite');
  perform kt.root();
  perform kt.afirma((select count(*) = 2 from pg_indexes where schemaname = 'kuadra' and tablename = 'intentos_acceso' and indexname in ('intentos_acceso_ip_idx', 'intentos_acceso_usuario_idx')), '(D) existen los indices por (ip_hash, creado_en) y (usuario, creado_en)');
end $$;

-- ---------------------------------------------------------------------------
-- (E) sesiones_revocadas_en y cadena de auditoria
-- ---------------------------------------------------------------------------
do $$
begin
  perform kt.como(3);
  perform kt.afirma((select sesiones_revocadas_en is null from kuadra.perfiles where id = kt.id('user', 3)), '(E) la app puede leer sesiones_revocadas_en');
  perform kt.falla($q$update kuadra.perfiles set sesiones_revocadas_en = now() where id = kt.id('user', 3)$q$, 'permission denied', '(E) la app no puede escribir sesiones_revocadas_en');
  perform kt.root();
  perform kt.afirma(kuadra.verificar_cadena_auditoria(kt.id('org', 1)) and kuadra.verificar_cadena_auditoria(kt.id('org', 2)), '(E) la cadena de auditoria sigue integra');
end $$;

do $$
declare v_faltan text;
begin
  select string_agg(l, ',') into v_faltan
    from unnest(array['A','B','C','D','E']) l
   where not exists (select 1 from kt.log where nombre like '(' || l || ')%');
  if v_faltan is not null then
    raise exception 'FAIL - casos sin ningun ok: %', v_faltan;
  end if;
  raise notice 'RESUMEN: % comprobaciones ok en 5 casos (etapa 3A)', (select count(*) from kt.log);
end $$;
