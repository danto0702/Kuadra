-- Pruebas de la etapa 8: planes, suscripciones y plataforma.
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
-- Dia relativo a hoy y mediodia local de ese dia.
create function kt.d(p int) returns date language sql stable as $$ select kt.hoy() + p $$;
create function kt.ts(p int, p_hora time default '12:00') returns timestamptz language sql stable as $$
  select (kt.d(p) + p_hora) at time zone 'America/Bogota'
$$;
create function kt.estado(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end $$;

-- ---------------------------------------------------------------------------
-- Datos. Usuarios: 1 admin A, 2 admin B, 3 cobrador A, 4 supervisor A, 5 bodeguero A, 6 plataforma,
-- 7 cuenta de otro producto (correo confirmado, sin membresia), 8 sin correo confirmado,
-- 9 cobrador A2, 20+ activaciones. Org A = 1, org B = 2.
-- La organizacion 99 la crea correr.sh ANTES de la migracion 1100 (relleno de existentes).
-- ---------------------------------------------------------------------------
create function kt.u(p int) returns uuid language sql as $$ select kt.id('user', p) $$;
create function kt.o(p int) returns uuid language sql as $$ select kt.id('org', p) $$;
create function kt.usuario(p int, p_correo text, p_confirmado boolean default true) returns void language sql as $$
  insert into auth.users (id, email, email_confirmed_at)
  values (kt.u(p), p_correo, case when p_confirmado then now() end)
$$;
-- Deja la suscripcion venciendo en hoy + p_dias.
create function kt.vence(p_org int, p_dias int, p_tipo text default null) returns void language sql as $$
  update kuadra.suscripciones set vigente_hasta = kt.d(p_dias), vigente_desde = least(vigente_desde, kt.d(p_dias)),
         tipo = coalesce(p_tipo, tipo)
   where org_id = kt.o(p_org)
$$;
create function kt.sus(p_org int) returns jsonb language sql as $$ select kuadra.suscripcion_interna(kt.o(p_org)) $$;

do $$
declare i int;
begin
  for i in 1..9 loop
    perform kt.usuario(i, 'persona' || i || '@ejemplo.co', i <> 8);
  end loop;
  insert into kuadra.organizaciones (id, nombre, creada_por) values (kt.o(1), 'Org A', kt.u(1)), (kt.o(2), 'Org B', kt.u(2));
  insert into kuadra.perfiles (id, usuario, nombre)
  select kt.u(n), 'usuario' || n, 'Persona ' || n from unnest(array[1, 2, 3, 4, 5, 6, 9]) n;
  insert into kuadra.plataforma_admins (user_id) values (kt.u(6));
  insert into kuadra.membresias (org_id, perfil_id, rol) values
    (kt.o(1), kt.u(1), 'admin'), (kt.o(2), kt.u(2), 'admin'), (kt.o(1), kt.u(3), 'cobrador'),
    (kt.o(1), kt.u(4), 'supervisor'), (kt.o(1), kt.u(5), 'bodeguero'), (kt.o(1), kt.u(9), 'cobrador');
  insert into kuadra.rutas (id, org_id, nombre, cobrador_id) values
    (kt.id('ruta', 1), kt.o(1), 'Ruta 1', kt.u(3)), (kt.id('ruta', 2), kt.o(1), 'Ruta 2', kt.u(9)),
    (kt.id('ruta', 3), kt.o(2), 'Ruta B', null);
  insert into kuadra.ruta_supervisores (org_id, ruta_id, perfil_id) values (kt.o(1), kt.id('ruta', 1), kt.u(4));
end $$;

-- (A) suscripcion automatica, relleno y catalogo
do $$
begin
  perform kt.afirma((select tipo = 'prueba' and plan_codigo = 'negocio' and vigente_desde = kt.hoy()
                            and vigente_hasta = kt.d(13) from kuadra.suscripciones where org_id = kt.o(1)),
                    '(A) cada organizacion nace con prueba de 14 dias (el primero cuenta)');
  perform kt.afirma((select tipo = 'prueba' and vigente_hasta = kt.d(13) from kuadra.suscripciones
                      where org_id = kt.o(99)), '(A) las organizaciones que ya existian se rellenan');
  perform kt.afirma(kt.sus(1) ->> 'estado' = 'prueba' and (kt.sus(1) ->> 'rutas_limite')::int = 20
                    and (kt.sus(1) ->> 'rutas_activas')::int = 2 and (kt.sus(1) ->> 'dias_restantes')::int = 13
                    and kt.sus(1) ->> 'solo_lectura_desde' = kt.d(19)::text and kt.sus(1) -> 'solo_lectura' = 'false'
                    and kt.sus(1) -> 'plan' = '{"codigo":"negocio","nombre":"Negocio"}' and kt.sus(1) -> 'ciclo' = 'null',
                    '(A) objeto suscripcion');
  perform kt.afirma((select array_agg(codigo || ':' || rutas_incluidas || ':' || precio_mensual || ':' || precio_anual
                                       || ':' || coalesce(precio_ruta_adicional::text, '-') order by orden)
                       = array['independiente:1:69000:690000:-', 'negocio:3:179000:1790000:55000',
                               'crecimiento:8:399000:3990000:50000', 'empresa:20:799000:7990000:40000']
                       from kuadra.planes), '(A) catalogo de planes aprobado');
  perform kt.afirma((select not disponible and precio_mensual is null from kuadra.servicios where codigo = 'whatsapp_api'),
                    '(A) servicio de WhatsApp inicial no disponible');
end $$;

-- (B) estados y bordes de fecha
do $$
declare r record; v_k date; v_m date;
begin
  for r in select * from (values (0, 'prueba', 'prueba'), (-1, 'prueba', 'gracia'), (-5, 'prueba', 'gracia'),
                                 (-6, 'prueba', 'solo_lectura'), (0, 'pagada', 'activa'), (-1, 'pagada', 'gracia'),
                                 (-5, 'pagada', 'gracia'), (-6, 'pagada', 'solo_lectura'), (30, 'pagada', 'activa'))
                          x(dias, tipo, estado) loop
    perform kt.vence(2, r.dias, r.tipo);
    perform kt.afirma(kt.sus(2) ->> 'estado' = r.estado and (kt.sus(2) ->> 'dias_restantes')::int = r.dias
                      and (kt.sus(2) -> 'solo_lectura')::boolean = (r.estado = 'solo_lectura'),
                      '(B) ' || r.tipo || ' con vencimiento hoy' || r.dias || ' es ' || r.estado);
  end loop;
  update kuadra.organizaciones set activa = false where id = kt.o(2);
  perform kt.afirma(kt.sus(2) ->> 'estado' = 'suspendida', '(B) organizacion inactiva: suspendida');
  update kuadra.organizaciones set activa = true where id = kt.o(2);

  -- zona de la organizacion: Kiritimati (+14) va siempre al menos un dia delante de Midway (-11)
  insert into kuadra.organizaciones (id, nombre, zona_horaria) values
    (kt.o(10), 'Kiritimati', 'Pacific/Kiritimati'), (kt.o(11), 'Midway', 'Pacific/Midway');
  v_m := (now() at time zone 'Pacific/Midway')::date;
  v_k := (now() at time zone 'Pacific/Kiritimati')::date;
  update kuadra.suscripciones set vigente_hasta = v_m - 5, vigente_desde = v_m - 20 where org_id in (kt.o(10), kt.o(11));
  perform kt.afirma(v_k > v_m and kt.sus(11) ->> 'estado' = 'gracia' and kt.sus(10) ->> 'estado' = 'solo_lectura',
                    '(B) "hoy" es la fecha local de cada organizacion');
  -- una zona inventada no regala dias
  update kuadra.organizaciones set zona_horaria = '<-00>+167' where id = kt.o(11);
  perform kt.afirma((select kuadra.hoy_suscripcion('<-00>+167') = (now() at time zone 'UTC')::date - 1),
                    '(B) una zona imposible se acota a UTC - 1 dia');
  update kuadra.organizaciones set zona_horaria = 'no/existe' where id = kt.o(11);
  perform kt.afirma(kt.sus(11) ->> 'estado' is not null, '(B) una zona invalida no rompe el calculo');

  perform kt.afirma(kuadra.fin_periodo('2027-01-15', 'mensual') = '2027-02-14'
                    and kuadra.fin_periodo('2027-01-31', 'mensual') = '2027-02-28'
                    and kuadra.fin_periodo('2027-03-01', 'mensual') = '2027-03-31'
                    and kuadra.fin_periodo('2027-01-29', 'mensual') = '2027-02-28'
                    and kuadra.fin_periodo('2027-03-31', 'mensual') = '2027-04-30'
                    and kuadra.fin_periodo('2027-02-28', 'mensual') = '2027-03-27'
                    and kuadra.fin_periodo('2028-01-31', 'mensual') = '2028-02-29'
                    and kuadra.fin_periodo('2027-12-31', 'mensual') = '2028-01-30'
                    and kuadra.fin_periodo('2027-05-10', 'anual') = '2028-05-09'
                    and kuadra.fin_periodo('2028-02-29', 'anual') = '2029-02-28',
                    '(B) fin de periodo, incluidos fines de mes');
  perform kt.vence(2, 13, 'prueba');
end $$;

-- ---------------------------------------------------------------------------
-- (C) solo lectura: tabla por tabla y funcion por funcion
-- ---------------------------------------------------------------------------
create function kt.cred(p_n int, p_cli int, p_ruta int) returns text language sql as $$
  select format($q$select kuadra.crear_credito(%L)$q$, jsonb_build_object(
    'id', kt.id('cred', p_n), 'org_id', kt.o(1), 'cliente_id', kt.id('cli', p_cli), 'ruta_id', kt.id('ruta', p_ruta),
    'condiciones', '{"modalidad":"cuota_fija","frecuencia":"semanal"}'::jsonb, 'capital', 100000, 'interes_total', 0,
    'fecha_inicio', kt.d(-8), 'cuotas', jsonb_build_array(
       jsonb_build_object('numero', 1, 'vencimiento', kt.d(-1), 'valor', 50000),
       jsonb_build_object('numero', 2, 'vencimiento', kt.d(6), 'valor', 50000))))
$$;

do $$
declare v_sql text;
begin
  insert into kuadra.clientes (id, org_id, ruta_id, nombre) values
    (kt.id('cli', 1), kt.o(1), kt.id('ruta', 1), 'Cliente 1'), (kt.id('cli', 2), kt.o(1), kt.id('ruta', 2), 'Cliente 2');
  insert into kuadra.referencias_cliente (id, org_id, cliente_id, nombre)
  values (kt.id('ref', 1), kt.o(1), kt.id('cli', 1), 'Referencia');
  insert into kuadra.plantillas_credito (org_id, nombre, modalidad, frecuencia, num_cuotas)
  values (kt.o(1), 'Semanal', 'cuota_fija', 'semanal', 4);
  perform kt.como(1);
  execute kt.cred(1, 1, 1);
  perform kuadra.abrir_caja(kt.id('ruta', 1), 10000);
  perform kuadra.abrir_caja(kt.id('ruta', 2), 0, kt.d(-1));
  perform kt.root();
  insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo,
                            cuenta_destino, monto, estado_verificacion, referencia, client_created_at)
  select kt.id('pago', 1), kt.o(1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.u(3), s.id, 'digital',
         'negocio', 10000, 'por_verificar', 'REF-1', now() from kuadra.sesiones_caja s where s.ruta_id = kt.id('ruta', 1);
  insert into kuadra.gastos (id, org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto, requiere_aprobacion,
                             foto_recibo_path, client_created_at)
  select kt.id('gasto', 1), s.org_id, s.id, s.ruta_id, s.cobrador_id, 'Transporte', 1000, true, 'x.webp', now()
    from kuadra.sesiones_caja s where s.ruta_id = kt.id('ruta', 1);
  perform kt.como(3);
  perform kuadra.registrar_movimiento_caja(jsonb_build_object('id', kt.id('mov', 1), 'tipo', 'entrega_parcial',
    'monto', 500, 'sesion_caja_id', (select id from kuadra.sesiones_caja where ruta_id = kt.id('ruta', 1))));
  perform kt.root();
  insert into kuadra.cuenta_cobrador (org_id, cobrador_id, tipo, origen, monto, motivo)
  values (kt.o(1), kt.u(3), 'cargo', 'cargo_manual', 5000, 'Prueba');
  perform kt.vence(1, -6);
  perform kt.afirma(kt.sus(1) ->> 'estado' = 'solo_lectura', '(C) la organizacion A queda en solo lectura');
end $$;

create function kt.ses(p_ruta int) returns uuid language sql security definer as $$
  select id from kuadra.sesiones_caja where ruta_id = kt.id('ruta', p_ruta) order by fecha desc limit 1
$$;

do $$
declare r record;
begin
  -- Inserciones (con el propietario: tambien aplica a las funciones del servidor)
  for r in select * from (values
    ('clientes', format($q$insert into kuadra.clientes (org_id, ruta_id, nombre) values (%L, %L, 'x')$q$, kt.o(1), kt.id('ruta', 1))),
    ('referencias_cliente', format($q$insert into kuadra.referencias_cliente (org_id, cliente_id, nombre) values (%L, %L, 'x')$q$, kt.o(1), kt.id('cli', 1))),
    ('novedades_cliente', format($q$insert into kuadra.novedades_cliente (org_id, cliente_id, ruta_id, tipo) values (%L, %L, %L, 'otro')$q$, kt.o(1), kt.id('cli', 1), kt.id('ruta', 1))),
    ('plantillas_credito', format($q$insert into kuadra.plantillas_credito (org_id, nombre, modalidad, frecuencia, num_cuotas) values (%L, 'x', 'cuota_fija', 'semanal', 2)$q$, kt.o(1))),
    ('creditos', format($q$insert into kuadra.creditos (org_id, cliente_id, ruta_id, condiciones, capital, interes_total, total, num_cuotas, fecha_inicio) values (%L, %L, %L, '{}', 1, 0, 1, 1, current_date)$q$, kt.o(1), kt.id('cli', 1), kt.id('ruta', 1))),
    ('cuotas', format($q$insert into kuadra.cuotas (org_id, credito_id, numero, vencimiento, valor) values (%L, %L, 9, current_date, 1)$q$, kt.o(1), kt.id('cred', 1))),
    ('sesiones_caja', format($q$insert into kuadra.sesiones_caja (org_id, ruta_id, cobrador_id, fecha) values (%L, %L, %L, current_date - 30)$q$, kt.o(1), kt.id('ruta', 1), kt.u(3))),
    ('pagos', format($q$insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, metodo, monto, origen) values (%L, %L, %L, %L, 'efectivo', 100, 'oficina')$q$, kt.o(1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1))),
    ('asignaciones_pago', format($q$insert into kuadra.asignaciones_pago (org_id, pago_id, cuota_id, credito_id, monto) select %L, %L, q.id, q.credito_id, 1 from kuadra.cuotas q where q.credito_id = %L and q.numero = 2$q$, kt.o(1), kt.id('pago', 1), kt.id('cred', 1))),
    ('gastos', format($q$insert into kuadra.gastos (org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto, foto_recibo_path) values (%L, %L, %L, %L, 'x', 1, 'x.webp')$q$, kt.o(1), kt.ses(1), kt.id('ruta', 1), kt.u(3))),
    ('movimientos_caja', format($q$insert into kuadra.movimientos_caja (org_id, sesion_caja_id, ruta_id, tipo, monto) values (%L, %L, %L, 'inyeccion', 1)$q$, kt.o(1), kt.ses(1), kt.id('ruta', 1))),
    ('cuenta_cobrador', format($q$insert into kuadra.cuenta_cobrador (org_id, cobrador_id, tipo, origen, monto, motivo) values (%L, %L, 'cargo', 'cargo_manual', 1, 'x')$q$, kt.o(1), kt.u(3))),
    ('rutas', format($q$insert into kuadra.rutas (org_id, nombre) values (%L, 'x')$q$, kt.o(1))),
    ('membresias', format($q$insert into kuadra.membresias (org_id, perfil_id, rol) values (%L, %L, 'cobrador')$q$, kt.o(1), kt.u(2))),
    ('ruta_supervisores', format($q$insert into kuadra.ruta_supervisores (org_id, ruta_id, perfil_id) values (%L, %L, %L)$q$, kt.o(1), kt.id('ruta', 2), kt.u(4)))
  ) x(t, q) loop
    perform kt.afirma(kt.estado(r.q) = 'KU402', '(C) solo lectura: insertar en ' || r.t);
  end loop;
  -- Cambios (cuenta_cobrador no admite cambios nunca)
  for r in select unnest(array['clientes', 'referencias_cliente', 'novedades_cliente', 'plantillas_credito',
      'creditos', 'cuotas', 'sesiones_caja', 'pagos', 'asignaciones_pago', 'gastos', 'movimientos_caja', 'rutas']) as t loop
    if r.t = 'novedades_cliente' then
      continue; -- sin filas previas en A: su disparador se comprueba con la insercion y la lista de abajo
    end if;
    perform kt.afirma(kt.estado(format('update kuadra.%I set org_id = org_id where org_id = %L', r.t, kt.o(1))) = 'KU402',
                      '(C) solo lectura: cambiar ' || r.t);
  end loop;
  perform kt.afirma(kt.n($q$select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
                             where c.relnamespace = 'kuadra'::regnamespace and t.tgname = 'aa_suscripcion_upd' and t.tgenabled = 'A'
                               and c.relname in ('clientes','referencias_cliente','novedades_cliente','plantillas_credito',
                                 'creditos','cuotas','sesiones_caja','pagos','asignaciones_pago','gastos',
                                 'movimientos_caja','cuenta_cobrador','rutas')$q$) = 13,
                    '(C) las 13 tablas tienen el disparador de cambios');
  perform kt.afirma(kt.estado(format('delete from kuadra.referencias_cliente where org_id = %L', kt.o(1))) = 'KU402',
                    '(C) solo lectura: borrar referencias');
  perform kt.afirma(kt.estado(format($q$insert into kuadra.clientes (org_id, ruta_id, nombre) values (%L, %L, 'b')$q$,
                                     kt.o(2), kt.id('ruta', 3))) = 'ok', '(C) otra organizacion no se afecta');
end $$;

-- Como la app (RLS): el mensaje y el codigo; un reintento de algo guardado no falla.
do $$
begin
  perform kt.como(1);
  perform kt.falla(format($q$insert into kuadra.clientes (org_id, ruta_id, nombre, creado_por) values (%L, %L, 'x', %L)$q$,
                          kt.o(1), kt.id('ruta', 1), kt.u(1)), 'puedes consultar y exportar', '(C) mensaje en espanol');
  perform kt.afirma(kt.estado(format($q$insert into kuadra.clientes (id, org_id, ruta_id, nombre, creado_por)
                                        values (%L, %L, %L, 'Cliente 1', %L) on conflict (id) do nothing$q$,
                                     kt.id('cli', 1), kt.o(1), kt.id('ruta', 1), kt.u(1))) = 'ok',
                    '(C) el reintento de un registro ya guardado no falla');
  perform kt.como(7);
  perform kt.afirma(kt.estado(format($q$insert into kuadra.clientes (org_id, ruta_id, nombre, creado_por) values (%L, %L, 'x', %L)$q$,
                                     kt.o(1), kt.id('ruta', 1), kt.u(7))) = '42501',
                    '(C) un ajeno recibe el rechazo de permisos, no el estado de la suscripcion');
end $$;

-- Funciones que escriben: todas KU402
do $$
declare r record;
begin
  for r in select * from (values
    (1, 'crear_credito', kt.cred(2, 1, 1)),
    (1, 'renovar_credito', format($q$select kuadra.renovar_credito(%L)$q$, jsonb_build_object('id', kt.id('cred', 3),
        'org_id', kt.o(1), 'cliente_id', kt.id('cli', 1), 'ruta_id', kt.id('ruta', 1), 'refinanciado_desde_id', kt.id('cred', 1),
        'condiciones', '{"modalidad":"cuota_fija","frecuencia":"semanal"}'::jsonb, 'capital', 200000, 'interes_total', 0,
        'fecha_inicio', kt.hoy(), 'cuotas', jsonb_build_array(jsonb_build_object('numero', 1, 'vencimiento', kt.d(7), 'valor', 200000))))),
    (1, 'anular_pago', format($q$select kuadra.anular_pago(%L, 'x')$q$, kt.id('pago', 1))),
    (1, 'verificar_pago', format($q$select kuadra.verificar_pago(%L, true, null)$q$, kt.id('pago', 1))),
    (1, 'resolver_gasto', format($q$select kuadra.resolver_gasto(%L, true)$q$, kt.id('gasto', 1))),
    (1, 'abrir_caja', format($q$select kuadra.abrir_caja(%L, 0, %L)$q$, kt.id('ruta', 2), kt.hoy())),
    (1, 'abrir_cajas_del_dia', format($q$select kuadra.abrir_cajas_del_dia(%L, %L)$q$, kt.o(1),
        jsonb_build_array(jsonb_build_object('ruta_id', kt.id('ruta', 2), 'base', 0)))),
    (1, 'registrar_movimiento_caja', format($q$select kuadra.registrar_movimiento_caja(%L)$q$, jsonb_build_object(
        'id', kt.id('mov', 2), 'tipo', 'inyeccion', 'monto', 100, 'sesion_caja_id', kt.ses(1)))),
    (1, 'confirmar_entrega', format($q$select kuadra.confirmar_entrega(%L, true)$q$, kt.id('mov', 1))),
    (3, 'precerrar_caja', format($q$select kuadra.precerrar_caja(%L, 0, %L)$q$, kt.ses(1), kt.id('ses', 50))),
    (1, 'cerrar_caja', format($q$select kuadra.cerrar_caja(%L, 0, 'descuento_cobrador', 'x')$q$, kt.ses(2))),
    (1, 'cerrar_sesion_caja', format($q$select kuadra.cerrar_sesion_caja(%L, 0)$q$, kt.ses(2))),
    (1, 'registrar_abono_cobrador', format($q$select kuadra.registrar_abono_cobrador(%L)$q$, jsonb_build_object(
        'id', kt.id('abono', 1), 'org_id', kt.o(1), 'cobrador_id', kt.u(3), 'origen', 'abono_cobrador', 'monto', 100, 'motivo', 'x'))),
    (1, 'registrar_pago_oficina', format($q$select kuadra.registrar_pago_oficina(%L)$q$, jsonb_build_object(
        'id', kt.id('pago', 9), 'org_id', kt.o(1), 'credito_id', kt.id('cred', 1), 'metodo', 'efectivo', 'monto', 100))),
    (1, 'guardar_plan_ruta', format($q$select kuadra.guardar_plan_ruta(%L)$q$, jsonb_build_object('ruta_id', kt.id('ruta', 1),
        'cliente_en', now(), 'plan', '{"orden":[],"base":null,"circuito":false,"seleccion":null}'::jsonb))),
    (1, 'fijar_ubicacion_cliente', format($q$select kuadra.fijar_ubicacion_cliente(%L, 4.6, -74.1)$q$, kt.id('cli', 1)))
  ) x(u, f, q) loop
    perform kt.como(r.u);
    perform kt.afirma(kt.estado(r.q) = 'KU402', '(C) solo lectura: funcion ' || r.f || ' (' || kt.estado(r.q) || ')');
    perform kt.root();
  end loop;
end $$;

-- Lo que sigue permitido
do $$
declare v jsonb; c text;
begin
  perform kt.como(1);
  perform kt.afirma(kuadra.reporte_indicadores(kt.o(1), kt.d(-30), kt.hoy()) ? 'cartera', '(C) reporte_indicadores funciona');
  foreach c in array array['cartera', 'cuotas', 'clientes', 'pagos', 'gastos', 'cierres', 'movimientos_caja'] loop
    perform kt.afirma(kuadra.exportar_datos(jsonb_build_object('org_id', kt.o(1), 'conjunto', c)) ? 'filas',
                      '(C) exportar_datos ' || c);
  end loop;
  perform kt.afirma(kuadra.estado_cuenta(kt.id('cli', 1)) ? 'creditos', '(C) estado_cuenta funciona');
  v := kuadra.mis_contextos() -> 0;
  perform kt.afirma(v ?& array['org_id', 'org_nombre', 'rol', 'config', 'rutas', 'suscripcion']
                    and v -> 'suscripcion' ->> 'estado' = 'solo_lectura', '(C) mis_contextos trae la suscripcion');
  v := kuadra.descargar_ruta(kt.id('ruta', 1));
  perform kt.afirma(v ?& array['generado_en', 'ruta', 'org', 'sesion_abierta', 'clientes', 'creditos', 'cuotas',
                               'plantillas', 'pagos_sesion', 'movimientos_sesion', 'gastos_sesion', 'sesion_cerrada',
                               'tope_gasto', 'pagos_oficina', 'rechazos', 'suscripcion']
                    and v -> 'suscripcion' ->> 'org_id' = kt.o(1)::text, '(C) descargar_ruta conserva sus claves y suma suscripcion');
  perform kt.afirma(kuadra.bandeja_verificacion(kt.o(1)) is not null and kuadra.resumen_caja(kt.ses(1)) is not null
                    and kuadra.panel_cajas(kt.o(1)) is not null and kuadra.cuentas_cobradores(kt.o(1)) is not null,
                    '(C) las consultas de verificacion y caja funcionan');
  perform kt.como(3);
  perform kt.afirma(kuadra.mis_contextos() -> 0 -> 'suscripcion' ->> 'estado' = 'solo_lectura',
                    '(C) el cobrador tambien recibe la suscripcion');
  update kuadra.perfiles set nombre = 'Cobrador' where id = kt.u(3);
  perform kt.como(1);
  update kuadra.membresias set activo = false where org_id = kt.o(1) and perfil_id = kt.u(9);
  perform kt.afirma((select not activo from kuadra.membresias where org_id = kt.o(1) and perfil_id = kt.u(9)),
                    '(C) desactivar una membresia sigue permitido');
  perform kt.afirma(kuadra.reportar_pago_suscripcion(jsonb_build_object('id', kt.id('psus', 90), 'org_id', kt.o(1),
    'plan', 'negocio', 'ciclo', 'mensual', 'medio', 'Nequi', 'referencia', 'A1')) = kt.id('psus', 90),
    '(C) reportar el pago sigue permitido');
  perform kt.como(6);
  perform kuadra.plataforma_resolver_pago(kt.id('psus', 90), 'confirmar');
  perform kt.como(1);
  perform kt.afirma(kt.estado(format($q$insert into kuadra.clientes (org_id, ruta_id, nombre, creado_por) values (%L, %L, 'x', %L)$q$,
                                     kt.o(1), kt.id('ruta', 1), kt.u(1))) = 'ok', '(C) al reactivar se vuelve a registrar');
  perform kt.root();
  perform kt.afirma(kt.sus(1) ->> 'estado' = 'activa'
                    and (select periodo_desde = kt.hoy() from kuadra.pagos_suscripcion where id = kt.id('psus', 90)),
                    '(C) confirmado desde solo lectura: el periodo empieza hoy');
  -- suspendida: sin acceso
  update kuadra.organizaciones set activa = false where id = kt.o(1);
  perform kt.como(1);
  perform kt.afirma(kuadra.mis_contextos() = '[]' and kt.estado(format('select kuadra.mi_suscripcion(%L)', kt.o(1))) = '42501',
                    '(C) suspendida: sin acceso');
  perform kt.root();
  update kuadra.organizaciones set activa = true where id = kt.o(1);
end $$;

-- ---------------------------------------------------------------------------
-- (D) limite de rutas
-- ---------------------------------------------------------------------------
create function kt.ruta_sql(p_org int, p_n int default 1) returns text language sql as $$
  select format($q$insert into kuadra.rutas (org_id, nombre) select %L, 'R' || g from generate_series(1, %s) g$q$, kt.o(p_org), p_n)
$$;
create function kt.activas(p_org int) returns int language sql security definer as $$ select kuadra.rutas_activas(kt.o(p_org)) $$;

do $$
declare v_r uuid;
begin
  insert into kuadra.organizaciones (id, nombre) values (kt.o(3), 'Limites');
  insert into kuadra.perfiles (id, usuario, nombre) select kt.u(7), 'ajeno', 'Ajeno' where false;
  execute kt.ruta_sql(3, 20);
  perform kt.afirma(kt.activas(3) = 20 and kt.estado(kt.ruta_sql(3)) = 'KU403', '(D) en prueba: 20 rutas y no 21');
  perform kt.afirma(kt.estado(format($q$update kuadra.suscripciones set tipo = 'pagada' where org_id = %L$q$, kt.o(3))) = 'ok', '(D) paso a pagada (dato de prueba)');
  -- con mas rutas que el limite se pueden seguir editando y desactivando
  perform kt.afirma(kt.estado(format($q$update kuadra.rutas set nombre = nombre || '.' where org_id = %L$q$, kt.o(3))) = 'ok',
                    '(D) editar rutas sobre el limite no falla');
  update kuadra.rutas set activa = false where org_id = kt.o(3);
  update kuadra.rutas set activa = true where id in (select id from kuadra.rutas where org_id = kt.o(3) limit 3);
  perform kt.afirma(kt.activas(3) = 3, '(D) activar hasta el limite del plan');
  select id into v_r from kuadra.rutas where org_id = kt.o(3) and not activa limit 1;
  perform kt.afirma(kt.estado(format('update kuadra.rutas set activa = true where id = %L', v_r)) = 'KU403',
                    '(D) activar una mas: KU403');
  perform kt.afirma(kt.estado(kt.ruta_sql(3)) = 'KU403', '(D) crear una activa mas: KU403');
  perform kt.afirma(kt.estado(format($q$insert into kuadra.rutas (org_id, nombre, activa) values (%L, 'inactiva', false)$q$, kt.o(3))) = 'ok',
                    '(D) crear una inactiva se permite');
  update kuadra.suscripciones set rutas_adicionales = 1 where org_id = kt.o(3);
  perform kt.afirma(kt.estado(kt.ruta_sql(3, 2)) = 'KU403' and kt.activas(3) = 3, '(D) dos de golpe con un cupo: ninguna');
  perform kt.afirma(kt.estado(kt.ruta_sql(3)) = 'ok' and (kt.sus(3) ->> 'rutas_limite')::int = 4,
                    '(D) la ruta adicional amplia el limite');
  perform kt.como(6);
  perform kt.afirma(kt.estado(format($q$select kuadra.plataforma_ajustar_suscripcion(%L)$q$, jsonb_build_object(
                      'org_id', kt.o(3), 'plan', 'independiente', 'rutas_adicionales', 0, 'motivo', 'x'))) = 'KU403',
                    '(D) no se ajusta a un plan menor con mas rutas activas');
  perform kt.afirma(kt.estado(format($q$select kuadra.plataforma_registrar_pago(%L)$q$, jsonb_build_object('id', kt.id('psus', 80),
                      'org_id', kt.o(3), 'plan', 'independiente', 'ciclo', 'mensual', 'monto', 69000, 'medio', 'x'))) = 'KU403',
                    '(D) no se paga un plan menor con mas rutas activas');
  perform kt.root();
  perform kt.afirma(kt.n(format('select count(*) from kuadra.pagos_suscripcion where org_id = %L', kt.o(3))) = 0,
                    '(D) el pago rechazado por limite no queda registrado');
end $$;

-- ---------------------------------------------------------------------------
-- (E) precios y pagos (org 4: admin usuario 2)
-- ---------------------------------------------------------------------------
create function kt.fin(p_desde date, p_ciclo text) returns date language sql security definer as $$
  select kuadra.fin_periodo(p_desde, p_ciclo)
$$;
create function kt.pr(p_org int, p_plan text, p_ciclo text, p_ad int default 0) returns jsonb language sql as $$
  select kuadra.calcular_precio(kt.o(p_org), p_plan, p_ciclo, p_ad)
$$;
create function kt.rep(p_n int, p_plan text default 'negocio', p_ciclo text default 'mensual', p_ad int default 0,
                       p_org int default 4) returns text language sql as $$
  select format('select kuadra.reportar_pago_suscripcion(%L)', jsonb_build_object('id', kt.id('psus', p_n),
    'org_id', kt.o(p_org), 'plan', p_plan, 'ciclo', p_ciclo, 'rutas_adicionales', p_ad, 'medio', 'Transferencia',
    'referencia', 'REF' || p_n, 'monto', 1))
$$;
create function kt.pg(p_n int) returns kuadra.pagos_suscripcion language sql security definer as $$
  select * from kuadra.pagos_suscripcion where id = kt.id('psus', p_n)
$$;
create function kt.s4() returns kuadra.suscripciones language sql security definer as $$
  select * from kuadra.suscripciones where org_id = kt.o(4)
$$;
create function kt.resolver(p_n int, p_accion text, p_motivo text default null) returns text language sql as $$
  select format('select kuadra.plataforma_resolver_pago(%L, %L, %L)', kt.id('psus', p_n), p_accion, p_motivo)
$$;

do $$
begin
  insert into kuadra.organizaciones (id, nombre, creada_por) values (kt.o(4), 'Pagos', kt.u(2));
  insert into kuadra.membresias (org_id, perfil_id, rol) values (kt.o(4), kt.u(2), 'admin');
  perform kt.como(2);
  perform kt.afirma(kt.pr(4, 'negocio', 'mensual') = '{"total":179000,"base":179000,"adicionales":0,"credito":0,"pactado":false}'::jsonb
                    || jsonb_build_object('desde', kt.d(14), 'hasta', kt.fin(kt.d(14), 'mensual')),
                    '(E) precio mensual');
  perform kt.afirma((kt.pr(4, 'negocio', 'anual', 2) ->> 'total')::bigint = 1790000 + 2 * 550000
                    and (kt.pr(4, 'crecimiento', 'mensual', 3) ->> 'total')::bigint = 399000 + 150000
                    and (kt.pr(4, 'empresa', 'anual', 1) ->> 'adicionales')::bigint = 400000
                    and (kt.pr(4, 'independiente', 'anual') ->> 'total')::bigint = 690000,
                    '(E) anual y rutas adicionales (anual = 10 veces)');
  perform kt.falla($q$select kt.pr(4, 'independiente', 'mensual', 1)$q$, 'no admite rutas adicionales', '(E) independiente sin adicionales');
  perform kt.falla($q$select kt.pr(4, 'negocio', 'semanal')$q$, 'ciclo', '(E) ciclo invalido');
  perform kt.falla($q$select kt.pr(4, 'nada', 'mensual')$q$, 'no esta disponible', '(E) plan inexistente');
  perform kt.falla($q$select kt.pr(4, 'negocio', 'mensual', -1)$q$, 'rutas adicionales', '(E) adicionales negativas');

  execute kt.rep(1);
  perform kt.afirma((kt.pg(1)).estado = 'reportado' and (kt.pg(1)).monto = 179000 and (kt.pg(1)).reportado_por = kt.u(2),
                    '(E) el monto lo calcula el servidor (se ignora el enviado)');
  execute kt.rep(1);
  perform kt.afirma(kt.n('select jsonb_array_length(kuadra.mi_suscripcion(kt.o(4)) -> ''pagos'')') = 1, '(E) reportar es idempotente por id');
  perform kt.afirma(kt.estado(kt.rep(1, 'empresa')) = '23505', '(E) mismo id con otros datos: error');
  perform kt.falla(kt.rep(2), 'pago por confirmar', '(E) un pago pendiente a la vez');
  perform kt.afirma(kt.estado(kt.resolver(1, 'confirmar')) = '42501', '(E) el admin no se confirma a si mismo');

  -- confirmar en prueba
  perform kt.como(6);
  execute kt.resolver(1, 'confirmar');
  perform kt.afirma((kt.pg(1)).periodo_desde = kt.d(14) and (kt.pg(1)).periodo_hasta = kt.fin(kt.d(14), 'mensual')
                    and (kt.s4()).tipo = 'pagada' and (kt.s4()).vigente_hasta = (kt.pg(1)).periodo_hasta
                    and (kt.s4()).ciclo = 'mensual' and (kt.s4()).vigente_desde = kt.hoy(),
                    '(E) confirmar en prueba: empieza al terminar la prueba y queda activa');
  perform kt.falla(kt.resolver(1, 'confirmar'), 'Solo se confirma', '(E) no se confirma dos veces');
  perform kt.falla(kt.resolver(1, 'rechazar', 'x'), 'Solo se rechaza', '(E) no se rechaza un confirmado');

  -- confirmar estando activa (cambia de plan y ciclo de inmediato)
  perform kt.como(2); execute kt.rep(2, 'crecimiento', 'anual', 1); perform kt.como(6);
  execute kt.resolver(2, 'confirmar');
  perform kt.afirma((kt.pg(2)).periodo_desde = kt.hoy() and (kt.s4()).plan_codigo = 'crecimiento'
                    and (kt.s4()).ciclo = 'anual' and (kt.s4()).rutas_adicionales = 1 and (kt.pg(2)).cambio
                    and (kt.pg(2)).credito = 179000 and (kt.pg(2)).monto = 3990000 + 500000 - 179000
                    and (kt.s4()).vigente_desde = kt.hoy() and (kt.s4()).rutas_plan = 8,
                    '(E) cambiar de plan estando activa: empieza hoy y descuenta lo no usado');
  -- anular: solo el ultimo
  perform kt.falla(kt.resolver(1, 'anular', 'x'), 'ultimo pago confirmado', '(E) solo se anula el ultimo confirmado');
  perform kt.falla(kt.resolver(2, 'anular'), 'motivo', '(E) anular exige motivo');
  execute kt.resolver(2, 'anular', 'Devuelto');
  perform kt.afirma((kt.pg(2)).estado = 'anulado' and (kt.s4()).plan_codigo = 'negocio' and (kt.s4()).rutas_adicionales = 0
                    and (kt.s4()).vigente_hasta = (kt.pg(1)).periodo_hasta and (kt.s4()).ciclo = 'mensual',
                    '(E) anular devuelve la vigencia anterior');
  perform kt.falla(kt.resolver(2, 'anular', 'x'), 'Solo se anula', '(E) no se anula dos veces');
  perform kt.falla(kt.resolver(2, 'confirmar'), 'Solo se confirma', '(E) no se confirma un anulado');
  execute kt.resolver(1, 'anular', 'Error');
  perform kt.afirma((kt.s4()).tipo = 'prueba' and (kt.s4()).vigente_hasta = kt.d(13) and (kt.s4()).ciclo is null,
                    '(E) anular el anterior devuelve la prueba');

  -- rechazar
  perform kt.como(2); execute kt.rep(3); perform kt.como(6);
  perform kt.falla(kt.resolver(3, 'rechazar'), 'motivo', '(E) rechazar exige motivo');
  execute kt.resolver(3, 'rechazar', 'No llego');
  perform kt.afirma((kt.pg(3)).estado = 'rechazado' and (kt.pg(3)).motivo = 'No llego' and (kt.s4()).tipo = 'prueba',
                    '(E) rechazado no cambia la suscripcion');
  perform kt.falla(kt.resolver(3, 'confirmar'), 'Solo se confirma', '(E) no se confirma un rechazado');

  -- confirmar en gracia
  perform kt.root(); perform kt.vence(4, -5); perform kt.como(2); execute kt.rep(4); perform kt.como(6);
  execute kt.resolver(4, 'confirmar');
  perform kt.afirma((kt.pg(4)).periodo_desde = kt.d(-4), '(E) en gracia: continua desde el vencimiento');
  -- confirmar en solo lectura
  perform kt.root(); perform kt.vence(4, -6); perform kt.como(2); execute kt.rep(5); perform kt.como(6);
  execute kt.resolver(5, 'confirmar');
  perform kt.afirma((kt.pg(5)).periodo_desde = kt.hoy() and (kt.s4()).vigente_desde = kt.hoy(),
                    '(E) en solo lectura: empieza hoy');

  -- precio pactado
  perform kuadra.plataforma_ajustar_suscripcion(jsonb_build_object('org_id', kt.o(4), 'precio_pactado', 120000,
    'precio_pactado_hasta', kt.hoy(), 'motivo', 'Fundador'));
  perform kt.afirma(kt.pr(4, 'negocio', 'mensual') = (kt.pr(4, 'negocio', 'mensual') || '{"total":120000,"base":120000,"adicionales":0,"credito":0,"pactado":true}')
                    and (kt.pr(4, 'negocio', 'anual', 1) ->> 'base')::bigint = 1200000
                    and (kt.pr(4, 'negocio', 'anual', 1) ->> 'adicionales')::bigint = 550000,
                    '(E) precio pactado vigente hasta su fecha (incluida)');
  perform kt.afirma((kt.pr(4, 'empresa', 'mensual') ->> 'base')::bigint = 799000, '(E) el pactado no aplica a otro plan');
  perform kt.como(2);
  perform kt.afirma(kuadra.mi_suscripcion(kt.o(4)) ->> 'precio_pactado' = '120000', '(E) mi_suscripcion informa el pactado');
  perform kt.root();
  update kuadra.suscripciones set precio_pactado_hasta = kt.d(-1) where org_id = kt.o(4);
  perform kt.como(2);
  perform kt.afirma((kt.pr(4, 'negocio', 'mensual') ->> 'total')::bigint = 179000, '(E) el pactado vence');
  perform kt.como(6);
  perform kt.falla(format($q$select kuadra.plataforma_ajustar_suscripcion(%L)$q$,
    jsonb_build_object('org_id', kt.o(4), 'precio_pactado', 1, 'motivo', 'x')), 'fecha limite', '(E) pactado sin fecha falla');
  perform kt.falla(format($q$select kuadra.plataforma_ajustar_suscripcion(%L)$q$,
    jsonb_build_object('org_id', kt.o(4), 'vigente_hasta', kt.hoy())), 'motivo', '(E) ajustar exige motivo');
  perform kuadra.plataforma_ajustar_suscripcion(jsonb_build_object('org_id', kt.o(4), 'vigente_hasta', kt.d(-6), 'motivo', 'x'));
  perform kt.afirma((kuadra.plataforma_organizacion(kt.o(4)) -> 'suscripcion' ->> 'estado') = 'solo_lectura', '(E) ajustar la vigencia');

  -- registrar directo
  perform kt.falla(format($q$select kuadra.plataforma_registrar_pago(%L)$q$, jsonb_build_object('id', kt.id('psus', 6),
    'org_id', kt.o(4), 'plan', 'negocio', 'ciclo', 'anual', 'monto', 1000000, 'medio', 'Efectivo')), 'indica el motivo',
    '(E) monto distinto exige motivo');
  perform kuadra.plataforma_registrar_pago(jsonb_build_object('id', kt.id('psus', 6), 'org_id', kt.o(4), 'plan', 'negocio',
    'ciclo', 'anual', 'monto', 1000000, 'medio', 'Efectivo', 'motivo', 'Descuento'));
  perform kuadra.plataforma_registrar_pago(jsonb_build_object('id', kt.id('psus', 6), 'org_id', kt.o(4), 'plan', 'negocio',
    'ciclo', 'anual', 'monto', 1000000, 'medio', 'Efectivo', 'motivo', 'Descuento'));
  perform kt.afirma((kt.pg(6)).estado = 'confirmado' and (kt.pg(6)).periodo_desde = kt.hoy()
                    and (kt.s4()).vigente_hasta = kt.fin(kt.hoy(), 'anual'),
                    '(E) registrar nace confirmado y es idempotente');
  perform kt.como(2); execute kt.rep(7); perform kt.como(6);
  perform kt.falla(format($q$select kuadra.plataforma_registrar_pago(%L)$q$, jsonb_build_object('id', kt.id('psus', 8),
    'org_id', kt.o(4), 'plan', 'negocio', 'ciclo', 'mensual', 'monto', 179000, 'medio', 'x')), 'pago por confirmar',
    '(E) con un reportado pendiente hay que resolverlo primero');
  perform kt.afirma(jsonb_array_length(kuadra.plataforma_pagos('reportado')) = 1
                    and kuadra.plataforma_pagos('reportado') -> 0 ->> 'org_nombre' = 'Pagos', '(E) plataforma_pagos');
  perform kt.root();
  perform kt.afirma(kt.estado(format('delete from kuadra.pagos_suscripcion where id = %L', kt.id('psus', 6))) = '55000'
                    and kt.estado(format('update kuadra.pagos_suscripcion set monto = 1 where id = %L', kt.id('psus', 6))) = '55000'
                    and kt.estado('truncate kuadra.pagos_suscripcion') = '55000',
                    '(E) un pago no se borra ni se cambia su monto');
end $$;

-- ---------------------------------------------------------------------------
-- (F) plataforma, servicios, ajustes, planes y permisos
-- ---------------------------------------------------------------------------
do $$
declare v jsonb; v2 jsonb; v_antes bigint;
begin
  perform kt.como(6);
  v := kuadra.plataforma_resumen();
  perform kt.afirma(v -> 'organizaciones' ?& array['prueba', 'activa', 'gracia', 'solo_lectura', 'suspendida']
                    and v ?& array['solicitudes_nuevas', 'pagos_por_confirmar', 'vencen_7_dias', 'ingreso_mes', 'mensual_recurrente']
                    and (v ->> 'pagos_por_confirmar')::int = 1, '(F) plataforma_resumen');
  -- recurrente: org 4 anual de 1.000.000 -> 83.333 ; org 1 mensual 179.000
  perform kt.afirma((v ->> 'mensual_recurrente')::bigint = 83333 + 179000, '(F) recurrente: anual / 12 hacia abajo');
  perform kt.afirma((v ->> 'ingreso_mes')::bigint = 1000000 + 179000 + 179000 + 179000,
                    '(F) ingreso del mes: solo confirmados');
  v := kuadra.plataforma_organizaciones(null, null, 2);
  v2 := kuadra.plataforma_organizaciones(null, null, 2, (v ->> 'siguiente')::uuid);
  perform kt.afirma(jsonb_array_length(v -> 'filas') = 2 and jsonb_array_length(v2 -> 'filas') = 2
                    and v -> 'filas' -> 1 <> v2 -> 'filas' -> 0, '(F) paginacion de organizaciones');
  v := kuadra.plataforma_organizaciones('persona1@', null);
  perform kt.afirma(jsonb_array_length(v -> 'filas') = 1 and v -> 'siguiente' = 'null'
                    and v -> 'filas' -> 0 ->> 'admin_correo' = 'persona1@ejemplo.co'
                    and v -> 'filas' -> 0 ->> 'admin_nombre' = 'Persona 1'
                    and v -> 'filas' -> 0 ?& array['suscripcion', 'nombre', 'creada_en', 'usuarios', 'ultima_actividad'],
                    '(F) busqueda por correo del creador y forma de la fila');
  perform kt.afirma(jsonb_array_length(kuadra.plataforma_organizaciones('limites', 'activa') -> 'filas') = 1
                    and jsonb_array_length(kuadra.plataforma_organizaciones('limites', 'gracia') -> 'filas') = 0,
                    '(F) filtro por estado');
  perform kt.afirma(kuadra.plataforma_organizacion(kt.o(4)) ?& array['pagos', 'servicios', 'eventos', 'suscripcion'],
                    '(F) plataforma_organizacion');
  -- no ve datos de la cartera
  perform kt.afirma(kt.n('select count(*) from kuadra.clientes') = 0 and kt.n('select count(*) from kuadra.creditos') = 0
                    and kt.n('select count(*) from kuadra.pagos') = 0 and kt.n('select count(*) from kuadra.cuotas') = 0,
                    '(F) la plataforma no lee clientes, creditos ni pagos');
  perform kt.afirma(kt.estado(format('select kuadra.estado_cuenta(%L)', kt.id('cli', 1))) = '42501'
                    and kt.estado(format('select kuadra.descargar_ruta(%L)', kt.id('ruta', 1))) = '42501'
                    and kt.estado(format('select kuadra.exportar_datos(%L)', jsonb_build_object('org_id', kt.o(1), 'conjunto', 'clientes'))) = '42501',
                    '(F) la plataforma no exporta ni descarga cartera');

  -- suspender
  perform kt.falla(format('select kuadra.plataforma_suspender(%L, true, '' '')', kt.o(4)), 'motivo', '(F) suspender exige motivo');
  perform kt.afirma(kuadra.plataforma_suspender(kt.o(4), true, 'Abuso') ->> 'estado' = 'suspendida', '(F) suspender');
  perform kt.como(2);
  perform kt.afirma(kt.estado(format('select kuadra.mi_suscripcion(%L)', kt.o(4))) = '42501', '(F) suspendida: sin acceso');
  perform kt.como(6);
  perform kt.afirma(kuadra.plataforma_suspender(kt.o(4), false, 'Aclarado') ->> 'estado' <> 'suspendida', '(F) reactivar');

  -- servicios
  perform kt.como(2);
  perform kt.falla(format($q$select kuadra.solicitar_servicio(%L, 'whatsapp_api')$q$, kt.o(4)), 'no esta disponible', '(F) servicio no disponible');
  perform kt.como(6);
  perform kuadra.plataforma_guardar_servicio('{"codigo":"whatsapp_api","disponible":true,"precio_mensual":30000}');
  perform kt.como(2);
  perform kuadra.solicitar_servicio(kt.o(4), 'whatsapp_api');
  perform kt.afirma(kuadra.mi_suscripcion(kt.o(4)) -> 'servicios' -> 0 ->> 'estado' = 'solicitado', '(F) solicitar servicio');
  perform kt.como(6);
  perform kuadra.plataforma_servicio(kt.o(4), 'whatsapp_api', 'activo');
  perform kt.como(2);
  perform kuadra.solicitar_servicio(kt.o(4), 'whatsapp_api');
  perform kt.afirma(kuadra.mi_suscripcion(kt.o(4)) -> 'servicios' -> 0 ->> 'estado' = 'activo', '(F) solicitar no degrada un servicio activo');

  -- ajustes y planes
  perform kt.como(6);
  perform kuadra.plataforma_guardar_ajustes('{"instrucciones_pago":"Consigna y reporta","contacto_correo":"c@ejemplo.co"}');
  perform kt.afirma(kuadra.plataforma_ajustes_ver() = '{"instrucciones_pago":"Consigna y reporta","contacto_whatsapp":"","contacto_correo":"c@ejemplo.co"}',
                    '(F) ajustes');
  perform kt.falla($q$select kuadra.plataforma_guardar_ajustes('{"otra":"x"}')$q$, 'no validos', '(F) clave de ajuste desconocida');
  select (kt.pg(6)).monto into v_antes;
  perform kuadra.plataforma_guardar_plan('{"codigo":"negocio","precio_mensual":189000}');
  perform kt.afirma((kuadra.plataforma_planes() -> 1 ->> 'precio_mensual')::int = 189000
                    and kuadra.plataforma_planes() -> 1 ->> 'nombre' = 'Negocio' and (kt.pg(6)).monto = v_antes,
                    '(F) editar el precio no afecta lo pagado');
  perform kuadra.plataforma_guardar_plan('{"codigo":"negocio","precio_mensual":179000}');
  perform kuadra.plataforma_guardar_plan('{"codigo":"nuevo","nombre":"Nuevo","rutas_incluidas":2,"precio_mensual":1,"precio_anual":10,"activo":false}');
  perform kt.afirma(jsonb_array_length(kuadra.plataforma_planes()) = 5, '(F) crear un plan');
  perform kt.como(2);
  perform kt.afirma(jsonb_array_length(kuadra.mi_suscripcion(kt.o(4)) -> 'planes') = 4
                    and kt.estado($q$select kt.pr(4, 'nuevo', 'mensual')$q$) = '22023', '(F) un plan inactivo no se ofrece');
  perform kt.root();
  perform kt.afirma(kt.estado($q$delete from kuadra.planes where codigo = 'nuevo'$q$) = '55000', '(F) los planes no se borran');
  perform kt.afirma(kt.estado('delete from kuadra.plataforma_eventos') = '55000'
                    and kt.estado('update kuadra.plataforma_eventos set accion = accion') = '55000'
                    and kt.estado('truncate kuadra.plataforma_eventos') = '55000', '(F) eventos: solo se agrega');
  perform kt.afirma(kt.n($q$select count(*) from kuadra.plataforma_eventos where actor = kt.id('user', 6)$q$) > 10, '(F) las acciones quedan registradas');
end $$;

-- Permisos: roles de la empresa, admin de otra empresa, cuenta ajena y anonimo
do $$
declare r record; u int; v_sql text; v_tablas text[];
begin
  for r in select * from (values
    ('mi_suscripcion', format('select kuadra.mi_suscripcion(%L)', kt.o(1))),
    ('calcular_precio', format($q$select kuadra.calcular_precio(%L, 'negocio', 'mensual')$q$, kt.o(1))),
    ('reportar_pago', kt.rep(70, p_org => 1)),
    ('solicitar_servicio', format($q$select kuadra.solicitar_servicio(%L, 'whatsapp_api')$q$, kt.o(1)))) x(f, q) loop
    foreach u in array array[2, 3, 4, 5, 7] loop
      perform kt.como(u);
      perform kt.afirma(kt.estado(r.q) = '42501', '(F) ' || r.f || ': usuario ' || u || ' sin permiso');
      perform kt.root();
    end loop;
    perform kt.anon();
    perform kt.afirma(kt.estado(r.q) = '42501', '(F) ' || r.f || ': anon sin permiso');
    perform kt.root();
  end loop;
  for r in select p.proname, format('select kuadra.%I(%s)', p.proname,
                    (select coalesce(string_agg('null::' || format_type(a.t, null), ','), '')
                       from unnest(p.proargtypes::oid[]) a(t))) as q
             from pg_proc p where p.pronamespace = 'kuadra'::regnamespace and p.proname like 'plataforma\_%'
              and p.proname <> 'plataforma_fila' loop
    foreach u in array array[1, 3, 7] loop
      perform kt.como(u);
      perform kt.afirma(kt.estado(r.q) = '42501', '(F) ' || r.proname || ': usuario ' || u || ' no es plataforma');
      perform kt.root();
    end loop;
    perform kt.anon();
    perform kt.afirma(kt.estado(r.q) = '42501', '(F) ' || r.proname || ': anon');
    perform kt.root();
  end loop;
  -- solo service_role / internas
  for r in select p.proname, format('select kuadra.%I(%s)', p.proname,
                    (select coalesce(string_agg('null::' || format_type(a.t, null), ','), '')
                       from unnest(p.proargtypes::oid[]) a(t))) as q
             from pg_proc p where p.pronamespace = 'kuadra'::regnamespace
              and (p.proname like 'registro\_%' or p.proname in ('crear_organizacion', 'crear_organizacion_interna',
                   'activar_interna', 'suscripcion_interna', 'org_solo_lectura', 'credito_disponible', 'cuenta_de_correo', 'plataforma_fila', 'aplicar_pago_suscripcion',
                   'correo_confirmado', 'evento', 'precio_interno', 'ajustes_interno', 'plan_json')) loop
    perform kt.como(1);
    perform kt.afirma(kt.estado(r.q) = '42501', '(F) authenticated no ejecuta ' || r.proname);
    perform kt.anon();
    perform kt.afirma(kt.estado(r.q) = '42501', '(F) anon no ejecuta ' || r.proname);
    perform kt.root();
  end loop;
  perform kt.como(7);
  perform kt.falla($q$select kuadra.crear_organizacion('Ajena', 'ajeno', 'Ajeno')$q$, 'permission denied',
                   '(F) una cuenta de otro producto no crea empresas');
  perform kt.afirma(kuadra.suscripcion_de(kt.o(1)) is null and kuadra.mis_contextos() = '[]', '(F) la cuenta ajena no ve suscripciones');
  perform kt.como(2);
  perform kt.afirma(kuadra.suscripcion_de(kt.o(1)) is null, '(F) aislamiento: no ve la suscripcion de otra empresa');
  perform kt.afirma(kuadra.mi_suscripcion(kt.o(2)) -> 'pagos' = '[]', '(F) aislamiento: no ve pagos ajenos');
  perform kt.afirma(kt.estado(kt.rep(90, p_org => 2)) = '23505', '(F) no puede reutilizar el pago de otra empresa');
  v_tablas := array['planes', 'suscripciones', 'pagos_suscripcion', 'servicios', 'servicios_org', 'solicitudes',
                    'intentos_registro', 'enlaces_clave', 'aceptaciones', 'plataforma_ajustes', 'plataforma_eventos'];
  foreach v_sql in array v_tablas loop
    perform kt.como(6);
    perform kt.afirma(kt.estado('select 1 from kuadra.' || v_sql) = '42501'
                      and kt.estado('delete from kuadra.' || v_sql) = '42501', '(F) sin acceso directo a ' || v_sql);
    perform kt.anon();
    perform kt.afirma(kt.estado('select 1 from kuadra.' || v_sql) = '42501', '(F) anon sin acceso a ' || v_sql);
    perform kt.root();
  end loop;
  perform kt.afirma(kt.n($q$select count(*) from pg_class where relnamespace = 'kuadra'::regnamespace and relkind = 'r'
                             and not (relrowsecurity and relforcerowsecurity)$q$) = 0, '(F) RLS forzada en todas las tablas');
  perform kt.afirma(kt.n($q$select count(*) from pg_proc where pronamespace = 'kuadra'::regnamespace and prosecdef
                             and not coalesce(proconfig @> array['search_path=""'], false)$q$) = 0,
                    '(F) SECURITY DEFINER con search_path vacio');
  perform kt.afirma(kt.n($q$select count(*) from pg_proc where pronamespace = 'public'::regnamespace$q$) = 0
                    and kt.n($q$select count(*) from pg_class where relnamespace = 'public'::regnamespace$q$) = 0,
                    '(F) nada en public');
end $$;

-- ---------------------------------------------------------------------------
-- (H) cambios con periodo vigente, rutas_plan y solo lectura de rutas (org 5: admin usuario 2)
-- ---------------------------------------------------------------------------
-- Simula que pasan p_n dias: corre hacia atras las fechas de la suscripcion y de sus pagos.
create function kt.pasar(p_org int, p_n int) returns void language plpgsql security definer as $$
begin
  alter table kuadra.pagos_suscripcion disable trigger transiciones;
  update kuadra.pagos_suscripcion set periodo_desde = periodo_desde - p_n, periodo_hasta = periodo_hasta - p_n
   where org_id = kt.o(p_org) and periodo_desde is not null;
  -- un reporte pendiente tambien "envejece": la fecha con la que se calculo se corre igual
  alter table kuadra.pagos_suscripcion disable trigger proteger_columnas;
  update kuadra.pagos_suscripcion
     set base_reporte = jsonb_set(base_reporte, '{vigente_hasta}',
                                  to_jsonb((base_reporte ->> 'vigente_hasta')::date - p_n))
   where org_id = kt.o(p_org) and estado = 'reportado';
  alter table kuadra.pagos_suscripcion enable always trigger proteger_columnas;
  alter table kuadra.pagos_suscripcion enable always trigger transiciones;
  update kuadra.suscripciones set vigente_desde = vigente_desde - p_n, vigente_hasta = vigente_hasta - p_n
   where org_id = kt.o(p_org);
end $$;
create function kt.s(p_org int) returns kuadra.suscripciones language sql security definer as $$
  select * from kuadra.suscripciones where org_id = kt.o(p_org)
$$;
-- Organizacion sin prueba vigente (el primer pago empieza hoy).
create function kt.org_vencida(p_org int) returns void language plpgsql security definer as $$
begin
  insert into kuadra.organizaciones (id, nombre, creada_por) values (kt.o(p_org), 'Cambios ' || p_org, kt.u(2));
  insert into kuadra.membresias (org_id, perfil_id, rol) values (kt.o(p_org), kt.u(2), 'admin');
  perform kt.vence(p_org, -10);
end $$;
-- La plataforma registra un pago por el total calculado. Devuelve el calculo.
create function kt.paga(p_org int, p_n int, p_plan text default 'negocio', p_ciclo text default 'mensual',
                        p_ad int default 0) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform kt.como(6);
  v := kuadra.calcular_precio(kt.o(p_org), p_plan, p_ciclo, p_ad);
  perform kuadra.plataforma_registrar_pago(jsonb_build_object('id', kt.id('psus', p_n), 'org_id', kt.o(p_org),
    'plan', p_plan, 'ciclo', p_ciclo, 'rutas_adicionales', p_ad, 'monto', v -> 'total', 'medio', 'x'));
  perform kt.root();
  return v;
end $$;
create function kt.calc(p_org int, p_plan text, p_ciclo text default 'mensual', p_ad int default 0) returns jsonb
language plpgsql as $$
declare v jsonb;
begin
  perform kt.como(2);
  v := kuadra.calcular_precio(kt.o(p_org), p_plan, p_ciclo, p_ad);
  perform kt.root();
  return v;
end $$;
-- Parte no usada de un valor cuando ya pasaron p_usados dias del periodo del pago.
create function kt.resto(p_n int, p_usados int) returns bigint language sql security definer as $$
  select (monto + credito) * (periodo_hasta - periodo_desde + 1 - p_usados) / (periodo_hasta - periodo_desde + 1)
    from kuadra.pagos_suscripcion where id = kt.id('psus', p_n)
$$;

do $$
declare v jsonb; v2 jsonb; c bigint; h date; i int;
begin
  -- subir de plan a mitad de mes
  perform kt.org_vencida(5);
  perform kt.paga(5, 100);
  perform kt.pasar(5, 10);
  c := kt.resto(100, 10);
  v := kt.calc(5, 'crecimiento');
  perform kt.afirma(c > 0 and c < 179000 and v = jsonb_build_object('total', 399000 - c, 'base', 399000, 'adicionales', 0,
      'credito', c, 'pactado', false, 'desde', kt.hoy(), 'hasta', kuadra.fin_periodo(kt.hoy(), 'mensual')),
    '(H) subir de plan a mitad de mes: credito y periodo desde hoy');
  perform kt.paga(5, 101, 'crecimiento');
  perform kt.afirma((kt.pg(101)).cambio and (kt.pg(101)).credito = c and (kt.pg(101)).monto = 399000 - c
                    and (kt.pg(101)).periodo_desde = (v ->> 'desde')::date and (kt.pg(101)).periodo_hasta = (v ->> 'hasta')::date
                    and (kt.s(5)).vigente_hasta = (v ->> 'hasta')::date and (kt.s(5)).rutas_plan = 8,
                    '(H) lo mostrado es lo aplicado');

  -- cambio sobre cambio
  perform kt.pasar(5, 5);
  c := kt.resto(101, 5);
  v := kt.calc(5, 'empresa');
  perform kt.afirma((v ->> 'credito')::bigint = c, '(H) cambio sobre cambio: solo cuenta desde el ultimo cambio');
  h := (kt.s(5)).vigente_hasta;
  perform kt.paga(5, 102, 'empresa');
  perform kt.afirma((kt.s(5)).rutas_plan = 20, '(H) segundo cambio aplicado');

  -- anular el cambio restaura plan, vigencia, rutas_plan y el credito disponible
  perform kt.como(6);
  perform kuadra.plataforma_resolver_pago(kt.id('psus', 102), 'anular', 'x');
  perform kt.root();
  perform kt.afirma((kt.s(5)).plan_codigo = 'crecimiento' and (kt.s(5)).rutas_plan = 8 and (kt.s(5)).vigente_hasta = h
                    and (kt.calc(5, 'empresa') ->> 'credito')::bigint = c, '(H) anular el cambio restaura el credito');

  -- renovar dos veces por adelantado y luego cambiar: cuentan las tres
  perform kt.org_vencida(6);
  perform kt.paga(6, 110); perform kt.paga(6, 111); perform kt.paga(6, 112);
  perform kt.afirma(not (kt.pg(111)).cambio and (kt.pg(111)).credito = 0
                    and (kt.pg(112)).periodo_desde = (kt.pg(111)).periodo_hasta + 1, '(H) renovar no es un cambio');
  perform kt.pasar(6, 3);
  perform kt.afirma((kt.calc(6, 'crecimiento') ->> 'credito')::bigint = kt.resto(110, 3) + 358000,
                    '(H) renovaciones por adelantado suman al credito');
  -- solo cambiar el ciclo es una renovacion
  v := kt.calc(6, 'negocio', 'anual');
  perform kt.afirma((v ->> 'credito')::int = 0 and v ->> 'desde' = ((kt.s(6)).vigente_hasta + 1)::text,
                    '(H) cambiar solo el ciclo no descuenta credito');
  -- los dias regalados no generan credito
  c := (kt.calc(6, 'crecimiento') ->> 'credito')::bigint;
  perform kt.como(6);
  perform kuadra.plataforma_ajustar_suscripcion(jsonb_build_object('org_id', kt.o(6), 'vigente_hasta',
    (kt.s(6)).vigente_hasta + 30, 'motivo', 'Regalo'));
  perform kt.root();
  perform kt.afirma((kt.calc(6, 'crecimiento') ->> 'credito')::bigint = c, '(H) los dias regalados no suman credito');

  -- bajar con credito mayor que el precio
  perform kt.org_vencida(7);
  perform kt.paga(7, 120, 'empresa', 'anual');
  perform kt.como(2);
  perform kt.falla(kt.rep(121, 'negocio', p_org => 7), 'Escríbenos para hacer este cambio', '(H) en linea no se puede');
  perform kt.afirma(kt.estado(kt.rep(121, 'negocio', p_org => 7)) = '55000', '(H) 55000');
  perform kt.root();
  v := kt.paga(7, 122, 'negocio');
  perform kt.afirma((v ->> 'total')::int = 0 and (v ->> 'credito')::bigint = 7990000 and (kt.pg(122)).monto = 0
                    and (kt.s(7)).plan_codigo = 'negocio' and (kt.s(7)).vigente_hasta = kuadra.fin_periodo(kt.hoy(), 'mensual'),
                    '(H) la plataforma si puede registrarlo');

  -- agregar una ruta a mitad de periodo
  perform kt.org_vencida(8);
  perform kt.paga(8, 130);
  perform kt.pasar(8, 12);
  c := kt.resto(130, 12);
  perform kt.paga(8, 131, 'negocio', 'mensual', 1);
  perform kt.afirma((kt.pg(131)).cambio and (kt.pg(131)).monto = 179000 + 55000 - c and (kt.pg(131)).periodo_desde = kt.hoy()
                    and (kuadra.suscripcion_interna(kt.o(8)) ->> 'rutas_limite')::int = 4,
                    '(H) agregar una ruta a mitad de periodo');

  -- editar el plan no cambia lo pagado; renovar copia lo vigente y anular devuelve lo anterior
  perform kt.como(6);
  perform kuadra.plataforma_guardar_plan('{"codigo":"negocio","rutas_incluidas":2}');
  perform kt.root();
  perform kt.afirma((kuadra.suscripcion_interna(kt.o(8)) ->> 'rutas_limite')::int = 4, '(H) editar el plan no cambia el limite pagado');
  perform kt.paga(8, 132, 'negocio', 'mensual', 1);
  perform kt.afirma((kt.s(8)).rutas_plan = 2, '(H) el siguiente pago copia las rutas del plan');
  perform kt.como(6);
  perform kuadra.plataforma_resolver_pago(kt.id('psus', 132), 'anular', 'x');
  perform kuadra.plataforma_guardar_plan('{"codigo":"negocio","rutas_incluidas":3}');
  perform kt.root();
  perform kt.afirma((kt.s(8)).rutas_plan = 3, '(H) anular restaura rutas_plan');
end $$;

-- reportar y confirmar otro dia, o con la suscripcion cambiada en medio
do $$
declare c bigint; m bigint;
begin
  perform kt.org_vencida(12);
  perform kt.paga(12, 140);
  perform kt.pasar(12, 5);
  perform kt.como(2); execute kt.rep(141, 'crecimiento', p_org => 12); perform kt.root();
  c := (kt.pg(141)).credito; m := (kt.pg(141)).monto;
  perform kt.pasar(12, 3);
  perform kt.como(6); execute kt.resolver(141, 'confirmar'); perform kt.root();
  perform kt.afirma((kt.pg(141)).credito = c and (kt.pg(141)).monto = m and (kt.pg(141)).periodo_desde = kt.hoy(),
                    '(H) confirmar dias despues respeta el credito guardado');

  -- ajuste de plan en medio
  perform kt.como(2); execute kt.rep(142, 'empresa', p_org => 12); perform kt.como(6);
  perform kuadra.plataforma_ajustar_suscripcion(jsonb_build_object('org_id', kt.o(12), 'plan', 'negocio', 'motivo', 'x'));
  perform kt.falla(kt.resolver(142, 'confirmar'), 'cambio desde que se reporto', '(H) no se confirma si ajustaron el plan');
  execute kt.resolver(142, 'rechazar', 'Cambio');
  perform kt.root();
  -- anulacion del pago que daba el credito, con otro reportado
  perform kt.como(2); execute kt.rep(143, 'empresa', p_org => 12); perform kt.como(6);
  execute kt.resolver(141, 'anular', 'x');
  perform kt.falla(kt.resolver(143, 'confirmar'), 'cambio desde que se reporto', '(H) no se confirma si anularon lo que daba credito');
  execute kt.resolver(143, 'rechazar', 'Cambio');
  perform kt.root();
  -- una renovacion que se volvio cambio tampoco
  perform kt.como(2); execute kt.rep(144, 'negocio', p_org => 12); perform kt.como(6);
  perform kuadra.plataforma_ajustar_suscripcion(jsonb_build_object('org_id', kt.o(12), 'plan', 'crecimiento', 'motivo', 'x'));
  perform kt.falla(kt.resolver(144, 'confirmar'), 'cambio desde que se reporto', '(H) renovacion que paso a ser cambio');
  -- una renovacion que sigue siendo renovacion si se confirma
  perform kuadra.plataforma_ajustar_suscripcion(jsonb_build_object('org_id', kt.o(12), 'plan', 'negocio',
    'vigente_hasta', (kt.s(12)).vigente_hasta + 2, 'motivo', 'x'));
  execute kt.resolver(144, 'confirmar');
  perform kt.root();
  perform kt.afirma((kt.pg(144)).estado = 'confirmado', '(H) una renovacion se confirma aunque ajusten la fecha');
end $$;

-- Propiedad: con secuencias al azar de pagos, dias y anulaciones inmediatas, el plan usado mas el que
-- queda (al precio diario mas barato de cada plan) nunca supera lo pagado.
create function kt.diario(p_org int) returns numeric language sql security definer as $$
  select (pl.precio_anual + s.rutas_adicionales * coalesce(pl.precio_ruta_adicional, 0) * 10) / 366.0
    from kuadra.suscripciones s join kuadra.planes pl on pl.codigo = s.plan_codigo where s.org_id = kt.o(p_org)
$$;
create function kt.quedan(p_org int) returns int language sql security definer as $$
  select case when tipo = 'pagada' then greatest(vigente_hasta - kt.hoy() + 1, 0) else 0 end
    from kuadra.suscripciones where org_id = kt.o(p_org)
$$;
do $$
declare
  seq int; paso int; org int; n int := 200; v_plan text; v_ad int; v jsonb; d int; r float8;
  v_pagado numeric; v_usado numeric; v_cambios int := 0; v_pagos int := 0;
begin
  perform setseed(0.42);
  for seq in 1..60 loop
    org := 100 + seq;
    perform kt.org_vencida(org);
    v_pagado := 0; v_usado := 0;
    for paso in 1..10 loop
      r := random();
      if r < 0.6 then
        v_plan := (array['independiente', 'negocio', 'crecimiento', 'empresa'])[1 + floor(random() * 4)::int];
        v_ad := case when v_plan = 'independiente' or random() < 0.6 then 0 else 1 + floor(random() * 3)::int end;
        n := n + 1;
        v := kt.paga(org, n, v_plan, (array['mensual', 'anual'])[1 + floor(random() * 2)::int], v_ad);
        v_pagos := v_pagos + 1;
        if (kt.pg(n)).cambio then v_cambios := v_cambios + 1; end if;
        if random() < 0.15 then
          perform kt.como(6);
          perform kuadra.plataforma_resolver_pago(kt.id('psus', n), 'anular', 'x');
          perform kt.root();
        else
          v_pagado := v_pagado + (v ->> 'total')::numeric;
        end if;
      else
        d := 1 + floor(random() * 45)::int;
        v_usado := v_usado + least(d, kt.quedan(org)) * kt.diario(org);
        perform kt.pasar(org, d);
      end if;
      if v_usado + kt.quedan(org) * kt.diario(org) > v_pagado + 1 then
        raise exception 'FAIL - (H) propiedad: secuencia % paso %: usado % + por usar % > pagado %', seq, paso,
          v_usado, kt.quedan(org) * kt.diario(org), v_pagado;
      end if;
    end loop;
  end loop;
  perform kt.afirma(v_pagos > 200 and v_cambios > 50,
                    format('(H) propiedad: %s pagos (%s cambios) sin dar mas plan que lo pagado', v_pagos, v_cambios));
end $$;

-- solo lectura: las rutas solo se pueden desactivar
do $$
declare v_r uuid; v_r2 uuid;
begin
  insert into kuadra.organizaciones (id, nombre) values (kt.o(13), 'Desactivar');
  insert into kuadra.membresias (org_id, perfil_id, rol) values (kt.o(13), kt.u(2), 'admin');
  insert into kuadra.rutas (id, org_id, nombre) values (kt.id('ruta', 131), kt.o(13), 'a'), (kt.id('ruta', 132), kt.o(13), 'b'),
    (kt.id('ruta', 133), kt.o(13), 'c');
  perform kt.vence(13, -6);
  v_r := kt.id('ruta', 131); v_r2 := kt.id('ruta', 132);
  perform kt.como(2);
  perform kt.afirma(kt.estado(format($q$update kuadra.rutas set activa = false, nombre = 'z' where id = %L$q$, v_r)) = 'KU402',
                    '(H) solo lectura: desactivar y renombrar no');
  perform kt.afirma(kt.estado(format($q$update kuadra.rutas set activa = false where id = %L$q$, v_r)) = 'ok',
                    '(H) solo lectura: desactivar una ruta si');
  perform kt.afirma(kt.estado(format('update kuadra.rutas set activa = true where id = %L', v_r)) = 'KU402',
                    '(H) solo lectura: reactivar no');
  perform kt.afirma(kt.estado(format('update kuadra.rutas set activa = false where id in (%L, %L)', v_r, v_r2)) = 'KU402'
                    and (select activa from kuadra.rutas where id = v_r2),
                    '(H) solo lectura: otro cambio en la misma sentencia rechaza todo');
  perform kt.root();
end $$;

-- Siempre queda al menos un administrador activo
create function kt.memb(p_cambio text, p_org int, p_user int default null) returns text language sql as $$
  select format('update kuadra.membresias set %s where org_id = %L', p_cambio, kt.o(p_org))
         || case when p_user is null then '' else format(' and perfil_id = %L', kt.u(p_user)) end
$$;
do $$
declare v_msg constant text := 'La empresa debe tener al menos un administrador activo';
begin
  insert into kuadra.organizaciones (id, nombre) values (kt.o(15), 'Admins');
  insert into kuadra.membresias (org_id, perfil_id, rol) values (kt.o(15), kt.u(2), 'admin'), (kt.o(15), kt.u(3), 'cobrador');
  perform kt.como(2);
  perform kt.falla(kt.memb('activo = false', 15, 2), v_msg, '(H) el unico administrador no se desactiva');
  perform kt.falla(kt.memb('rol = ''supervisor''', 15, 2), v_msg, '(H) el unico administrador no cambia de rol');
  perform kt.afirma(kt.estado(kt.memb('activo = false', 15, 2)) = '55000', '(H) 55000');
  perform kt.afirma(kt.estado(kt.memb('tope_credito = 1', 15, 2)) = 'ok'
                    and kt.estado(kt.memb('activo = false', 15, 3)) = 'ok', '(H) otros cambios siguen permitidos');
  perform kt.root();
  perform kt.afirma(kt.estado(format('delete from kuadra.membresias where org_id = %L and perfil_id = %L', kt.o(15), kt.u(2))) = '55000',
                    '(H) tampoco se borra');
  insert into kuadra.membresias (org_id, perfil_id, rol) values (kt.o(15), kt.u(1), 'admin');
  perform kt.como(2);
  perform kt.falla(kt.memb('activo = false', 15), v_msg, '(H) no se desactivan todos en una sentencia');
  perform kt.afirma(kt.estado(kt.memb('activo = false', 15, 2)) = 'ok', '(H) con otro administrador si se puede salir');
  perform kt.root();
  perform kt.afirma(kt.estado(kt.memb('rol = ''cobrador''', 15, 1)) = '55000',
                    '(H) un administrador inactivo no cuenta');
end $$;

-- ---------------------------------------------------------------------------
-- (I) varios creditos activos por cliente (org 16: admin usuario 2, cobrador usuario 3)
-- ---------------------------------------------------------------------------
create function kt.cred16(p_n int, p_cli int, p_cuota bigint) returns void language plpgsql as $$
begin
  perform kuadra.crear_credito(jsonb_build_object(
    'id', kt.id('cred', p_n), 'org_id', kt.o(16), 'cliente_id', kt.id('cli', p_cli), 'ruta_id', kt.id('ruta', 161),
    'condiciones', '{"modalidad":"cuota_fija","frecuencia":"semanal"}'::jsonb, 'capital', p_cuota * 4, 'interes_total', 0,
    'fecha_inicio', kt.d(-8), 'cuotas', (select jsonb_agg(jsonb_build_object('numero', g, 'vencimiento', kt.d(-8 + 7 * g),
                                                                            'valor', p_cuota)) from generate_series(1, 4) g)));
end $$;
-- Una parte de un cobro, como la envia la app (RLS y "on conflict do nothing").
create function kt.parte(p_n int, p_cred int, p_monto bigint, p_grupo int, p_ref text, p_hora text default '10:00',
                         p_ses int default 160, p_banco text default 'Nequi') returns text language sql as $$
  select format($q$insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id,
      metodo, cuenta_destino, monto, banco, referencia, grupo_pago_id, estado_verificacion, client_created_at)
    select %L, c.org_id, c.id, c.cliente_id, c.ruta_id, auth.uid(), %L, %L, %L, %s, %L, %L, %L, %L, %L
      from kuadra.creditos c where c.id = %L on conflict (id) do nothing$q$,
    kt.id('pago', p_n), kt.id('ses', p_ses), case when p_ref is null then 'efectivo' else 'digital' end,
    case when p_ref is not null then 'negocio' end, p_monto, case when p_ref is not null then p_banco end, p_ref,
    kt.id('grupo', p_grupo), case when p_ref is null then 'no_aplica' else 'por_verificar' end,
    (kt.hoy() + p_hora::time) at time zone 'America/Bogota', kt.id('cred', p_cred))
$$;
create function kt.item(p_pago int) returns jsonb language sql as $$
  select e from jsonb_array_elements(kuadra.bandeja_verificacion(kt.o(16))) e where e -> 'pago' ->> 'id' = kt.id('pago', p_pago)::text
$$;
create function kt.alerta(p_item jsonb, p_codigo text) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(p_item -> 'alertas') a where a ->> 'codigo' = p_codigo)
$$;

do $$
declare v jsonb; a jsonb; b jsonb; i int; v_b_antes jsonb;
begin
  insert into kuadra.organizaciones (id, nombre) values (kt.o(16), 'Varios');
  insert into kuadra.membresias (org_id, perfil_id, rol) values (kt.o(16), kt.u(2), 'admin'), (kt.o(16), kt.u(3), 'cobrador');
  insert into kuadra.rutas (id, org_id, nombre, cobrador_id) values (kt.id('ruta', 161), kt.o(16), 'R16', kt.u(3));
  insert into kuadra.clientes (id, org_id, ruta_id, nombre) values
    (kt.id('cli', 161), kt.o(16), kt.id('ruta', 161), 'Dos creditos'), (kt.id('cli', 162), kt.o(16), kt.id('ruta', 161), 'Otro');
  insert into kuadra.sesiones_caja (id, org_id, ruta_id, cobrador_id, fecha) values
    (kt.id('ses', 160), kt.o(16), kt.id('ruta', 161), kt.u(3), kt.hoy()),
    (kt.id('ses', 161), kt.o(16), kt.id('ruta', 161), kt.u(3), kt.d(-1));
  perform kt.como(2);
  perform kt.cred16(161, 161, 50000);
  perform kt.cred16(162, 161, 30000);
  perform kt.cred16(163, 162, 30000);
  perform kt.afirma(kt.n(format('select count(*) from kuadra.creditos where cliente_id = %L and estado = ''activo''', kt.id('cli', 161))) = 2,
                    '(I) un cliente con dos creditos activos');

  -- un cobro: transferencia repartida en dos creditos mas efectivo
  perform kt.como(3);
  execute kt.parte(161, 161, 50000, 1, 'TX-1');
  execute kt.parte(162, 162, 20000, 1, 'tx 1', p_banco => ' NEQUI ');
  execute kt.parte(163, 162, 10000, 1, null);
  perform kt.afirma(kt.n('select count(*) from kuadra.pagos where grupo_pago_id = kt.id(''grupo'', 1)') = 3,
                    '(I) la misma referencia en dos creditos del mismo cobro');
  perform kt.afirma(kt.estado(kt.parte(161, 161, 50000, 1, 'TX-1')) = 'ok', '(I) el reintento no falla');
  perform kt.falla(kt.parte(164, 161, 1000, 1, 'TX-1'), 'pagos_referencia_uq', '(I) mismo credito dos veces');
  perform kt.afirma(kt.estado(kt.parte(164, 161, 1000, 1, 'TX-1')) = '23505'
                    and kt.estado(kt.parte(164, 162, 1000, 2, 'TX-1')) = '23505', '(I) otro grupo: 23505');
  perform kt.afirma(kt.estado(kt.parte(164, 163, 1000, 1, 'TX-1')) = '23505', '(I) grupo ajeno con otro cliente');
  execute kt.parte(165, 163, 1000, 3, 'TX-3');
  perform kt.afirma(kt.estado(kt.parte(164, 161, 1000, 1, 'TX-1', '10:01')) = '23505'
                    and kt.estado(kt.parte(164, 162, 1000, 4, 'TX-3')) = '23505', '(I) otra hora u otro cliente');
  execute kt.parte(166, 161, 1000, 5, 'TX-5');
  perform kt.afirma(kt.estado(kt.parte(164, 162, 1000, 5, 'TX-5', p_ses => 161)) = '23505', '(I) otra jornada');
  perform kt.como(2);
  perform kt.afirma(kt.estado(kt.parte(164, 162, 1000, 5, 'TX-5')) = '23505', '(I) otra persona con el mismo grupo');
  perform kt.afirma(kt.estado(replace(kt.parte(164, 163, 1000, 9, 'TX-1'), 'on conflict (id) do nothing', '')) = '23505',
                    '(I) sin on conflict tambien');
  perform kt.como(7);
  perform kt.afirma(kt.estado(kt.parte(164, 161, 1000, 8, 'TX-1')) in ('ok', '42501'), '(I) un ajeno no averigua referencias');
  perform kt.como(3);
  perform kt.afirma(kt.estado(format('select kuadra.anular_pago(%L, ''x'')', kt.id('pago', 165))) = 'ok'
                    and kt.estado(format('select kuadra.anular_pago(%L, ''x'')', kt.id('pago', 166))) = 'ok', '(I) limpieza');

  -- bandeja: suma de los creditos del cobro (50.000 + 30.000 = 50.000 + 20.000 + 10.000)
  perform kt.root();
  insert into storage.objects (bucket_id, name) values ('kuadra-comprobantes', kt.o(16)::text || '/pagos/' || kt.id('pago', 161)::text || '.webp');
  perform kt.como(2);
  a := kt.item(161); b := kt.item(162);
  perform kt.afirma((a ->> 'cuota_esperada')::int = 80000 and (b ->> 'cuota_esperada')::int = 80000
                    and not kt.alerta(a, 'monto_distinto') and not kt.alerta(b, 'monto_distinto'),
                    '(I) bandeja: cuota esperada y total suman los creditos');
  perform kt.afirma(not kt.alerta(a, 'referencia_parecida') and not kt.alerta(b, 'referencia_parecida'),
                    '(I) bandeja: sin falsa alerta de referencia dentro del cobro');
  perform kt.afirma(not kt.alerta(b, 'sin_foto') and b -> 'pago' ->> 'foto_path' like '%' || kt.id('pago', 161)::text || '.webp',
                    '(I) bandeja: una foto sirve para la transferencia');

  -- rechazar solo una parte
  perform kuadra.verificar_pago(kt.id('pago', 162), false, 'No llego completo');
  a := kt.item(161);
  perform kt.afirma(kt.alerta(a, 'monto_distinto') and (a ->> 'cuota_esperada')::int = 80000
                    and (select estado_verificacion from kuadra.pagos where id = kt.id('pago', 161)) = 'por_verificar',
                    '(I) rechazar una parte no toca la otra y el total baja');
  v := kuadra.novedades_ruta(kt.id('ruta', 161));
  perform kt.afirma(jsonb_array_length(v -> 'rechazos') = 1 and v -> 'rechazos' -> 0 ->> 'credito_id' = kt.id('cred', 162)::text,
                    '(I) novedades_ruta: solo la parte rechazada');
  perform kt.como(3);
  perform kt.afirma(kt.estado(kt.parte(167, 162, 20000, 2, 'TX-1')) = '23505', '(I) sigue protegida por la otra parte');
  execute kt.parte(167, 162, 20000, 1, 'TX-1');
  execute format('select kuadra.anular_pago(%L, ''x'')', kt.id('pago', 167));
  perform kt.afirma((select anulado_en is null from kuadra.pagos where id = kt.id('pago', 161)), '(I) anular solo una parte');

  v := kuadra.descargar_ruta(kt.id('ruta', 161));
  perform kt.afirma((select count(*) from jsonb_array_elements(v -> 'creditos') e where e ->> 'cliente_id' = kt.id('cli', 161)::text) = 2
                    and (select (e ->> 'saldo')::int from jsonb_array_elements(v -> 'creditos') e where e ->> 'id' = kt.id('cred', 161)::text) = 150000
                    and (select (e ->> 'saldo')::int from jsonb_array_elements(v -> 'creditos') e where e ->> 'id' = kt.id('cred', 162)::text) = 110000,
                    '(I) descargar_ruta: cada credito con su saldo');
  perform kt.como(2);
  v := kuadra.estado_cuenta(kt.id('cli', 161));
  perform kt.afirma(jsonb_array_length(v -> 'creditos') = 2
                    and (select sum((c ->> 'pagado')::int) from jsonb_array_elements(v -> 'creditos') c) = 60000
                    and (select sum(jsonb_array_length(c -> 'pagos')) from jsonb_array_elements(v -> 'creditos') c) = 5,
                    '(I) estado_cuenta: ambos creditos con sus pagos');
  v := kuadra.reporte_indicadores(kt.o(16), kt.d(-30), kt.hoy());
  perform kt.afirma((v -> 'cartera' ->> 'clientes')::int = 2 and (v -> 'cartera' ->> 'creditos')::int = 3,
                    '(I) reporte_indicadores no duplica clientes');
  perform kt.afirma(jsonb_array_length(kuadra.exportar_datos(jsonb_build_object('org_id', kt.o(16), 'conjunto', 'clientes')) -> 'filas') = 2
                    and jsonb_array_length(kuadra.exportar_datos(jsonb_build_object('org_id', kt.o(16), 'conjunto', 'cartera')) -> 'filas') = 3,
                    '(I) exportar_datos: un cliente por fila y un credito por fila');

  -- renovar uno sin tocar el otro
  v_b_antes := (select to_jsonb(s) from kuadra.saldos_credito s where credito_id = kt.id('cred', 162));
  perform kuadra.renovar_credito(jsonb_build_object('id', kt.id('cred', 164), 'org_id', kt.o(16),
    'cliente_id', kt.id('cli', 161), 'ruta_id', kt.id('ruta', 161), 'refinanciado_desde_id', kt.id('cred', 161),
    'condiciones', '{"modalidad":"cuota_fija","frecuencia":"semanal"}'::jsonb, 'capital', 300000, 'interes_total', 0,
    'fecha_inicio', kt.hoy(), 'cuotas', jsonb_build_array(jsonb_build_object('numero', 1, 'vencimiento', kt.d(7), 'valor', 300000))));
  perform kt.afirma((select estado from kuadra.creditos where id = kt.id('cred', 161)) = 'refinanciado'
                    and (select estado from kuadra.creditos where id = kt.id('cred', 162)) = 'activo'
                    and (select to_jsonb(s) from kuadra.saldos_credito s where credito_id = kt.id('cred', 162)) = v_b_antes,
                    '(I) renovar uno no toca el otro');

  -- oficina
  for i in 1..1 loop
    perform kuadra.registrar_pago_oficina(jsonb_build_object('id', kt.id('pago', 170), 'org_id', kt.o(16),
      'credito_id', kt.id('cred', 162), 'metodo', 'digital', 'monto', 1000, 'banco', 'Nequi', 'referencia', 'OF-1',
      'grupo_pago_id', kt.id('grupo', 70)));
  end loop;
  perform kt.falla(format('select kuadra.registrar_pago_oficina(%L)', jsonb_build_object('id', kt.id('pago', 171),
    'org_id', kt.o(16), 'credito_id', kt.id('cred', 164), 'metodo', 'digital', 'monto', 1000, 'banco', 'Nequi',
    'referencia', 'OF-1')), 'pagos_referencia_uq', '(I) oficina sin grupo: referencia repetida');
  perform kuadra.registrar_pago_oficina(jsonb_build_object('id', kt.id('pago', 171), 'org_id', kt.o(16),
    'credito_id', kt.id('cred', 164), 'metodo', 'digital', 'monto', 1000, 'banco', 'Nequi', 'referencia', 'OF-1',
    'grupo_pago_id', kt.id('grupo', 70)));
  perform kt.afirma((select count(*) from kuadra.pagos where grupo_pago_id = kt.id('grupo', 70)) = 2, '(I) oficina: un cobro en dos creditos');
  perform kt.root();
  alter table kuadra.pagos disable trigger proteger_columnas;
  update kuadra.pagos set synced_at = now() - interval '11 minutes' where grupo_pago_id = kt.id('grupo', 70);
  alter table kuadra.pagos enable always trigger proteger_columnas;
  perform kt.como(2);
  perform kt.falla(format('select kuadra.registrar_pago_oficina(%L)', jsonb_build_object('id', kt.id('pago', 172),
    'org_id', kt.o(16), 'credito_id', kt.id('cred', 163), 'metodo', 'digital', 'monto', 1000, 'banco', 'Nequi',
    'referencia', 'OF-1', 'grupo_pago_id', kt.id('grupo', 70))), 'pagos_referencia_uq', '(I) oficina: el grupo no se reutiliza despues');
  perform kt.root();
  -- la regla tambien cubre cambiar la referencia de un pago vigente
  alter table kuadra.pagos disable trigger proteger_columnas;
  perform kt.afirma(kt.estado(format('update kuadra.pagos set referencia = ''tx-1'' where id = %L', kt.id('pago', 170))) = '23505',
                    '(I) cambiar a una referencia de otro cobro: 23505');
  alter table kuadra.pagos enable always trigger proteger_columnas;
  perform kt.afirma((select indexdef like '%credito_id%' and indexdef like '%referencia_normalizada%'
                       from pg_indexes where schemaname = 'kuadra' and indexname = 'pagos_referencia_uq'),
                    '(I) el indice conserva nombre y suma el credito');
end $$;

-- ---------------------------------------------------------------------------
-- (G) solicitudes, activacion y enlaces de clave
-- ---------------------------------------------------------------------------
create function kt.sol(p_correo text, p_empresa text default 'Nueva SAS') returns void language sql as $$
  select kuadra.registro_solicitar(jsonb_build_object('persona', 'Ana', 'empresa', p_empresa, 'correo', p_correo,
    'telefono', '3001234567', 'rutas', 4, 'plan', 'crecimiento', 'autoriza_datos', true, 'mayor_edad', true,
    'politica_version', 'v1'), 'iphash')
$$;
create function kt.sid(p_empresa text) returns uuid language sql security definer as $$
  select id from kuadra.solicitudes where empresa = p_empresa order by creada_en desc, id limit 1
$$;
create function kt.h(p text) returns text language sql as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
create function kt.act(p_token text, p_usuario text) returns text language sql as $$
  select format($q$select kuadra.activar_solicitud(%L, %L, 'Ana Gomez', 'v1')$q$, p_token, p_usuario)
$$;

do $$
declare v jsonb; v_org uuid; i int; v_vence timestamptz;
begin
  perform kt.usuario(20, 'ana@ejemplo.co');
  perform kt.usuario(21, 'otro@ejemplo.co');
  perform kt.usuario(22, 'sinconfirmar@ejemplo.co', false);
  perform kt.servicio();
  for i in 1..5 loop perform kt.sol('  ANA@Ejemplo.co '); end loop;
  perform kt.root();
  perform kt.afirma(kt.n($q$select count(*) from kuadra.solicitudes where correo = 'ana@ejemplo.co'$q$) = 3,
                    '(G) maximo 3 por correo al dia, en silencio');
  perform kt.servicio();
  perform kt.falla($q$select kuadra.registro_solicitar('{"correo":"a@b.co","autoriza_datos":false,"mayor_edad":true,"politica_version":"v1"}', 'x')$q$,
                   'autorizaciones', '(G) exige autorizacion y mayoria de edad');
  for i in 1..20 loop
    perform kt.afirma(not kuadra.registro_limitar('solicitar', 'ip-a'), '(G) solicitar ' || i || ' de 20');
  end loop;
  perform kt.afirma(kuadra.registro_limitar('solicitar', 'ip-a') and not kuadra.registro_limitar('solicitar', 'ip-b'),
                    '(G) la solicitud 21 de una IP se limita');
  perform kt.root();
  update kuadra.intentos_registro set creado_en = now() - interval '3 days' where ip_hash = 'ip-a';
  update kuadra.intentos_registro set creado_en = now() - interval '47 hours' where ip_hash = 'ip-b';
  perform kt.servicio();
  perform kuadra.registro_limitar('consultar', 'ip-c');
  perform kt.afirma((select count(*) = 0 from kuadra.intentos_registro where ip_hash = 'ip-a')
                    and (select count(*) = 1 from kuadra.intentos_registro where ip_hash = 'ip-b'),
                    '(G) los intentos de mas de 2 dias se borran');
  for i in 1..10 loop perform kuadra.registro_limitar('activar', 'ip-a'); end loop;
  perform kt.afirma(kuadra.registro_limitar('activar', 'ip-a'), '(G) limite de activar por IP');
  perform kt.afirma(kuadra.registro_planes() ?& array['planes', 'contacto']
                    and jsonb_array_length(kuadra.registro_planes() -> 'planes') = 4
                    and kuadra.registro_planes() -> 'contacto' ->> 'correo' = 'c@ejemplo.co', '(G) planes publicos');

  perform kt.afirma(kt.estado(format('select kuadra.registro_enlace(%L, %L, %L)', kt.u(1), kt.sid('Nueva SAS'), kt.h('t1'))) = '42501',
                    '(G) solo la plataforma genera enlaces');
  v := kuadra.registro_enlace(kt.u(6), kt.sid('Nueva SAS'), kt.h('t1'));
  perform kt.afirma(v ->> 'correo' = 'ana@ejemplo.co'
                    and (v ->> 'vence')::timestamptz between now() + interval '71 hours' and now() + interval '73 hours',
                    '(G) enlace de 72 horas');
  perform kt.afirma(kuadra.registro_consultar(kt.h('t1')) = '{"empresa":"Nueva SAS","persona":"Ana","correo":"ana@ejemplo.co","cuenta_existente":true,"cuenta_confirmada":true}',
                    '(G) consultar un enlace valido');
  perform kt.root();
  update auth.users set email_confirmed_at = null where id = kt.u(20);
  perform kt.afirma(kuadra.registro_consultar(kt.h('t1')) ->> 'cuenta_confirmada' = 'false'
                    and kuadra.registro_consultar(kt.h('t1')) ->> 'cuenta_existente' = 'true',
                    '(G) cuenta registrada sin confirmar');
  perform kt.sol('sinconfirmar@ejemplo.co', 'Sin Confirmar');
  perform kt.sol('nadie@ejemplo.co', 'Sin Cuenta');
  perform kt.como(6);
  perform kt.afirma((select jsonb_object_agg(e ->> 'empresa' || '/' || (e ->> 'correo'), e ->> 'cuenta')
                       from jsonb_array_elements(kuadra.plataforma_solicitudes()) e)
                    @> '{"Sin Confirmar/sinconfirmar@ejemplo.co":"sin_confirmar","Sin Cuenta/nadie@ejemplo.co":"ninguna"}',
                    '(G) plataforma_solicitudes dice como esta la cuenta');
  perform kt.root();
  delete from kuadra.solicitudes where empresa in ('Sin Confirmar', 'Sin Cuenta');
  update auth.users set email_confirmed_at = now() where id = kt.u(20);
  perform kt.afirma((select e ->> 'cuenta' from jsonb_array_elements(
                       (select jsonb_agg(to_jsonb(s) || jsonb_build_object('cuenta', kuadra.cuenta_de_correo(s.correo)))
                          from kuadra.solicitudes s)) e limit 1) = 'confirmada', '(G) cuenta confirmada');
  perform kt.servicio();
  perform kuadra.registro_enlace(kt.u(6), kt.sid('Nueva SAS'), kt.h('t2'));
  perform kt.afirma(kuadra.registro_consultar(kt.h('t1')) is null and kuadra.registro_consultar(kt.h('t2')) is not null,
                    '(G) generar otro invalida el anterior');

  perform kt.como(21);
  perform kt.falla(kt.act('t2', 'ana.gomez'), 'otro correo', '(G) otra cuenta no activa');
  perform kt.como(22);
  perform kt.falla(kt.act('t2', 'ana.gomez'), 'no esta confirmado', '(G) sin correo confirmado no activa');
  perform kt.anon();
  perform kt.afirma(kt.estado(kt.act('t2', 'ana.gomez')) = '42501', '(G) anon no activa');
  perform kt.como(20);
  perform kt.falla(kt.act('nada', 'ana.gomez'), 'no es valido', '(G) token desconocido');
  perform kt.falla(kt.act('t1', 'ana.gomez'), 'no es valido', '(G) token reemplazado');
  perform kt.root();
  update kuadra.solicitudes set token_vence = now() - interval '1 second' where token_hash = kt.h('t2');
  perform kt.como(20);
  perform kt.falla(kt.act('t2', 'ana.gomez'), 'ya vencio', '(G) token vencido');
  perform kt.servicio();
  perform kt.afirma(kuadra.registro_consultar(kt.h('t2')) is null, '(G) consultar un token vencido: nada');
  perform kuadra.registro_enlace(kt.u(6), kt.sid('Nueva SAS'), kt.h('t3'));
  perform kt.como(20);
  perform kt.falla(kt.act('t3', 'usuario1'), 'ya esta en uso', '(G) usuario ocupado');
  v_org := kuadra.activar_solicitud('t3', 'ana.gomez', 'Ana Gomez', 'v1');
  perform kt.falla(kt.act('t3', 'ana.gomez'), 'no es valido', '(G) token usado');
  v := kuadra.mis_contextos() -> 0;
  perform kt.afirma(v ->> 'org_id' = v_org::text and v ->> 'rol' = 'admin' and v ->> 'org_nombre' = 'Nueva SAS'
                    and v -> 'suscripcion' ->> 'estado' = 'prueba' and v -> 'suscripcion' -> 'plan' ->> 'codigo' = 'crecimiento'
                    and (v -> 'suscripcion' ->> 'dias_restantes')::int = 13, '(G) empresa creada con su prueba y plan de interes');
  perform kt.root();
  perform kt.afirma(kt.n(format($q$select count(*) from kuadra.aceptaciones where perfil_id = %L and org_id = %L
                             and documento = 'terminos' and version = 'v1'$q$, kt.u(20), v_org)) = 1
                    and (select estado = 'activada' and org_id = v_org and token_hash is null from kuadra.solicitudes
                          where id = (select id from kuadra.solicitudes where org_id = v_org)),
                    '(G) aceptacion y solicitud activada');
  perform kt.afirma(kt.estado('delete from kuadra.aceptaciones') = '55000' and kt.estado('update kuadra.aceptaciones set version = ''x''') = '55000',
                    '(G) aceptaciones: solo se agrega');
  perform kt.falla(format('select kuadra.registro_enlace(%L, %L, %L)', kt.u(6), (select id from kuadra.solicitudes where org_id = v_org), kt.h('t4')),
                   'ya fue resuelta', '(G) no hay enlace para una solicitud activada');
  perform kt.como(6);
  v := kuadra.plataforma_solicitudes('nueva');
  perform kt.afirma(jsonb_array_length(v) = 2 and not v -> 0 ? 'token_hash' and not v -> 0 ? 'ip_hash', '(G) solicitudes sin hashes');
  perform kuadra.plataforma_descartar_solicitud((v -> 0 ->> 'id')::uuid, 'Repetida');
  perform kt.falla(format('select kuadra.plataforma_descartar_solicitud(%L, ''x'')', v -> 0 ->> 'id'), 'ya fue resuelta', '(G) descartar una vez');

  -- enlaces de clave
  perform kt.servicio();
  perform kt.afirma(kt.estado(format('select kuadra.registro_clave_destino(%L, %L)', kt.u(1), v_org)) = '42501',
                    '(G) solo la plataforma pide enlaces de clave');
  perform kt.afirma(kuadra.registro_clave_destino(kt.u(6), v_org) = kt.u(20), '(G) destino: el administrador que creo la empresa');
  v_vence := kuadra.registro_clave_enlace(kt.u(6), v_org, kt.h('c1'));
  perform kt.afirma(v_vence between now() + interval '119 minutes' and now() + interval '121 minutes', '(G) enlace de 2 horas');
  perform kuadra.registro_clave_enlace(kt.u(6), v_org, kt.h('c2'));
  perform kt.afirma(kuadra.registro_clave_consumir(kt.h('c1')) is null, '(G) el anterior queda invalidado');
  perform kt.afirma(kuadra.registro_clave_consumir(kt.h('c2')) = kt.u(20) and kuadra.registro_clave_consumir(kt.h('c2')) is null,
                    '(G) un solo uso');
  perform kuadra.registro_clave_liberar(kt.h('c2'));
  perform kt.afirma(kuadra.registro_clave_consumir(kt.h('c2')) = kt.u(20), '(G) se libera si fallo el cambio');
  perform kuadra.registro_clave_liberar(kt.h('c1'));
  perform kt.afirma(kuadra.registro_clave_consumir(kt.h('c1')) is null, '(G) liberar no revive uno reemplazado');
  perform kt.root();
  update kuadra.enlaces_clave set usado_en = null, token_vence = now() - interval '1 second';
  perform kt.afirma(kuadra.registro_clave_consumir(kt.h('c2')) is null, '(G) vencido');

  -- dos administradores para la carrera de correr.sh
  insert into kuadra.organizaciones (id, nombre) values (kt.o(14), 'Dos admins');
  perform kt.usuario(31, 'uno@ejemplo.co');
  perform kt.usuario(32, 'dos@ejemplo.co');
  insert into kuadra.perfiles (id, usuario, nombre) values (kt.u(31), 'admin.uno', 'Uno'), (kt.u(32), 'admin.dos', 'Dos');
  insert into kuadra.membresias (org_id, perfil_id, rol) values (kt.o(14), kt.u(31), 'admin'), (kt.o(14), kt.u(32), 'admin');

  -- datos para la prueba de concurrencia (correr.sh)
  insert into kuadra.organizaciones (id, nombre) values (kt.o(9), 'Carrera');
  update kuadra.suscripciones set tipo = 'pagada' where org_id = kt.o(9);
  execute kt.ruta_sql(9, 2);
  perform kt.usuario(30, 'carrera@ejemplo.co');
  insert into kuadra.solicitudes (persona, empresa, correo, telefono, politica_version, estado, token_hash, token_vence)
  values ('Carrera', 'Empresa Carrera', 'carrera@ejemplo.co', '3000000000', 'v1', 'enlace_enviado', repeat('c', 64), now() + interval '1 hour');
end $$;

-- ---------------------------------------------------------------------------
-- (J) pago en linea con Wompi (orgs 201 en adelante; admin usuario 2)
-- ---------------------------------------------------------------------------
create function kt.crea(p_org int, p_plan text default 'negocio', p_ciclo text default 'mensual', p_ad int default 0,
                        p_pruebas boolean default false, p_actor int default 2) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform kt.servicio();
  v := kuadra.crear_pago_en_linea(kt.o(p_org), p_plan, p_ciclo, p_ad, kt.u(p_actor), p_pruebas);
  perform kt.root();
  return v;
end $$;
create function kt.li(p_ref text) returns kuadra.pagos_en_linea language sql security definer as $$
  select * from kuadra.pagos_en_linea where referencia = p_ref
$$;
-- Confirma como lo hace la funcion; p_dif se suma a los centavos correctos.
create function kt.conf(p_ref text, p_wid text, p_estado text default 'APPROVED', p_dif int default 0,
                        p_moneda text default 'COP', p_pruebas boolean default false) returns jsonb language plpgsql as $$
declare v jsonb; c bigint := (kt.li(p_ref)).monto * 100 + p_dif;
begin
  perform kt.servicio();
  v := kuadra.confirmar_pago_en_linea(p_ref, p_wid, p_estado, c, p_moneda, 'CARD', p_pruebas);
  perform kt.root();
  return v;
end $$;
create function kt.wompi(p_org int) returns bigint language sql security definer as $$
  select count(*) from kuadra.pagos_suscripcion where org_id = kt.o(p_org) and medio = 'wompi'
$$;
create function kt.eventos(p_org int, p_accion text) returns bigint language sql security definer as $$
  select count(*) from kuadra.plataforma_eventos where org_id = kt.o(p_org) and accion = p_accion
$$;
create function kt.pendientes() returns int language plpgsql as $$
declare v int;
begin
  perform kt.como(6);
  v := (kuadra.plataforma_resumen() ->> 'en_linea_por_revisar')::int;
  perform kt.root();
  return v;
end $$;

do $$
declare v jsonb; r text; h date; s text; n int;
begin
  -- aprobado: se aplica una vez; renueva aunque este en solo lectura
  perform kt.org_vencida(201);
  perform kt.afirma(kt.sus(201) ->> 'estado' = 'solo_lectura', '(J) parte de solo lectura');
  v := kt.crea(201);
  r := v ->> 'referencia';
  perform kt.afirma(r ~ '^KUA-[0-9a-f]{32}$' and (v ->> 'monto')::bigint = (kt.calc(201, 'negocio') ->> 'total')::bigint
                    and (v ->> 'vence')::timestamptz between now() + interval '59 minutes' and now() + interval '61 minutes'
                    and (kt.li(r)).estado = 'creado' and kt.wompi(201) = 0, '(J) crear: referencia, monto y vencimiento');
  perform kt.afirma(kt.conf(r, 'w1', 'PENDING') ->> 'estado' = 'creado' and (kt.li(r)).wompi_id is null,
                    '(J) PENDING no cambia nada');
  v := kt.conf(r, 'w1');
  perform kt.afirma(v = jsonb_build_object('estado', 'aprobado', 'motivo', null, 'org_id', kt.o(201)), '(J) aprobado');
  perform kt.afirma(kt.wompi(201) = 1 and kt.sus(201) ->> 'estado' = 'activa' and kt.sus(201) -> 'solo_lectura' = 'false'
                    and exists (select 1 from kuadra.pagos_suscripcion p where p.id = (kt.li(r)).pago_id
                                 and p.estado = 'confirmado' and p.referencia = r and p.monto = (kt.li(r)).monto
                                 and p.periodo_desde = kt.hoy() and p.reportado_por = kt.u(2)),
                    '(J) queda el pago wompi y el periodo desde hoy');
  h := (kt.s(201)).vigente_hasta;
  v := kt.conf(r, 'w1');
  perform kt.afirma(v ->> 'estado' = 'aprobado' and kt.wompi(201) = 1 and (kt.s(201)).vigente_hasta = h
                    and kt.eventos(201, 'en_linea_aprobado') = 1, '(J) repetir el mismo aviso no cambia nada');
  perform kt.afirma(kt.conf(r, 'w0', 'DECLINED') ->> 'estado' = 'aprobado' and (kt.li(r)).wompi_id = 'w1',
                    '(J) un rechazo atrasado no deshace lo aprobado');
  n := kt.pendientes();
  v := kt.conf(r, 'w2');
  perform kt.afirma(v ->> 'estado' = 'por_revisar' and v ->> 'motivo' = 'duplicado' and (kt.li(r)).wompi_id = 'w1'
                    and kt.wompi(201) = 1 and (kt.s(201)).vigente_hasta = h and kt.pendientes() = n + 1,
                    '(J) segunda transaccion aprobada: duplicado sin segundo periodo');
  perform kt.conf(r, 'w2');
  perform kt.como(6);
  v := (select x from jsonb_array_elements(kuadra.plataforma_en_linea('por_revisar')) x where x ->> 'referencia' = r);
  perform kt.root();
  perform kt.afirma(kt.eventos(201, 'en_linea_duplicado') = 1 and v ->> 'wompi_id' = 'w1'
                    and v -> 'otras_transacciones' = '["w2"]' and v ->> 'org_nombre' = 'Cambios 201'
                    and not v ? 'base_reporte', '(J) se conservan las dos transacciones');

  -- monto, moneda y ambiente
  perform kt.org_vencida(202);
  h := (kt.s(202)).vigente_hasta;
  r := kt.crea(202) ->> 'referencia';
  v := kt.conf(r, 'm1', 'APPROVED', 100);
  perform kt.afirma(v ->> 'estado' = 'por_revisar' and v ->> 'motivo' = 'monto', '(J) monto distinto');
  r := kt.crea(202) ->> 'referencia';
  perform kt.afirma(kt.conf(r, 'm2', 'APPROVED', 0, 'USD') ->> 'motivo' = 'moneda', '(J) moneda distinta');
  r := kt.crea(202) ->> 'referencia';
  perform kt.afirma(kt.conf(r, 'm3', 'APPROVED', 0, 'COP', true) ->> 'motivo' = 'ambiente', '(J) ambiente distinto');
  r := kt.crea(202, p_pruebas => true) ->> 'referencia';
  perform kt.afirma(kt.conf(r, 'm4', 'APPROVED', 0, 'COP', true) ->> 'motivo' = 'prueba', '(J) un pago de prueba no da periodo');
  perform kt.afirma(kt.wompi(202) = 0 and (kt.s(202)).vigente_hasta = h and (kt.li(r)).estado = 'por_revisar',
                    '(J) ninguno crea pago ni periodo');

  -- reporte a mano pendiente
  perform kt.org_vencida(203);
  r := kt.crea(203) ->> 'referencia';
  perform kt.como(2); execute kt.rep(900, 'negocio', p_org => 203); perform kt.root();
  s := to_jsonb(kt.pg(900))::text;
  v := kt.conf(r, 'p1');
  perform kt.afirma(v ->> 'estado' = 'por_revisar' and v ->> 'motivo' = 'reporte_pendiente' and kt.wompi(203) = 0
                    and to_jsonb(kt.pg(900))::text = s, '(J) con reporte pendiente: por revisar y el reporte intacto');
  perform kt.afirma(kt.estado('select kt.crea(203)') = '55000', '(J) con reporte pendiente no se crea otro cobro');

  -- cambio de plan y la suscripcion cambia en medio
  perform kt.org_vencida(204);
  perform kt.paga(204, 901);
  r := kt.crea(204, 'crecimiento') ->> 'referencia';
  perform kt.afirma((kt.li(r)).cambio and (kt.li(r)).credito > 0, '(J) cambio de plan con credito');
  perform kt.como(6);
  perform kuadra.plataforma_ajustar_suscripcion(jsonb_build_object('org_id', kt.o(204), 'plan', 'empresa', 'motivo', 'x'));
  perform kt.root();
  h := (kt.s(204)).vigente_hasta;
  v := kt.conf(r, 'c1');
  perform kt.afirma(v ->> 'motivo' = 'suscripcion_cambiada' and kt.wompi(204) = 0 and (kt.s(204)).vigente_hasta = h
                    and not exists (select 1 from kuadra.pagos_suscripcion where org_id = kt.o(204) and estado = 'reportado'),
                    '(J) suscripcion cambiada: por revisar, sin pago a medias');

  -- las rutas ya no caben
  perform kt.org_vencida(205);
  r := kt.crea(205, 'independiente') ->> 'referencia';
  perform kt.vence(205, 5);
  execute kt.ruta_sql(205, 2);
  v := kt.conf(r, 'r1');
  perform kt.afirma(v ->> 'motivo' = 'rutas' and kt.wompi(205) = 0, '(J) las rutas ya no caben');
  perform kt.afirma(kt.estado($q$select kt.crea(205, 'independiente')$q$) = 'KU403', '(J) ni se deja crear');

  -- rechazado y luego aprobado
  perform kt.org_vencida(206);
  r := kt.crea(206) ->> 'referencia';
  perform kt.afirma(kt.conf(r, 'd1', 'DECLINED') ->> 'estado' = 'rechazado' and kt.wompi(206) = 0, '(J) rechazado');
  perform kt.afirma(kt.conf(r, 'd2', 'ERROR') ->> 'estado' = 'rechazado', '(J) otro intento fallido');
  perform kt.afirma(kt.conf(r, 'd3') ->> 'estado' = 'aprobado' and kt.wompi(206) = 1 and (kt.li(r)).wompi_id = 'd3',
                    '(J) rechazado y luego aprobado');

  -- anulada despues de aprobada
  h := (kt.s(206)).vigente_hasta;
  n := kt.pendientes();
  v := kt.conf(r, 'd3', 'VOIDED');
  perform kt.conf(r, 'd3', 'VOIDED');
  perform kt.afirma(v ->> 'estado' = 'por_revisar' and v ->> 'motivo' = 'anulada' and (kt.s(206)).vigente_hasta = h
                    and (select estado = 'confirmado' from kuadra.pagos_suscripcion where id = (kt.li(r)).pago_id)
                    and kt.eventos(206, 'en_linea_anulada') = 1 and kt.pendientes() = n + 1,
                    '(J) VOIDED tras aprobado: por revisar sin revertir');
  perform kt.como(2);
  perform kt.afirma(kt.estado(format('select kuadra.plataforma_cerrar_en_linea(%L, ''x'')', r)) = '42501'
                    and kt.estado('select kuadra.plataforma_en_linea()') = '42501', '(J) solo la plataforma revisa');
  perform kt.como(6);
  perform kt.afirma(kt.estado(format('select kuadra.plataforma_cerrar_en_linea(%L, ''  '')', r)) = '22023', '(J) la nota es obligatoria');
  perform kuadra.plataforma_cerrar_en_linea(r, 'Devuelto');
  perform kt.afirma(kt.estado(format('select kuadra.plataforma_cerrar_en_linea(%L, ''x'')', r)) = '55000', '(J) se cierra una vez');
  perform kt.root();
  perform kt.afirma((kt.li(r)).estado = 'cerrado' and (kt.li(r)).cerrado_por = kt.u(6) and (kt.li(r)).nota_cierre = 'Devuelto'
                    and kt.eventos(206, 'cerrar_en_linea') = 1 and kt.pendientes() = n, '(J) cerrado con evento');
  v := kt.conf(r, 'd4');
  perform kt.afirma(v ->> 'estado' = 'por_revisar' and v ->> 'motivo' = 'duplicado' and kt.wompi(206) = 1
                    and kt.eventos(206, 'en_linea_duplicado') = 1 and kt.pendientes() = n + 1,
                    '(J) dinero de mas tras cerrar: vuelve a la lista');
  perform kt.como(6);
  perform kuadra.plataforma_cerrar_en_linea(r, 'Devuelto el segundo');
  perform kt.root();
  v := kt.conf(r, 'd4');
  perform kt.afirma(v ->> 'estado' = 'cerrado' and kt.eventos(206, 'en_linea_duplicado') = 1 and kt.pendientes() = n,
                    '(J) repetir el aviso ya atendido no reabre');

  -- quien puede crear
  perform kt.org_vencida(207);
  perform kt.afirma(kt.estado('select kt.crea(1, p_actor => 3)') = '42501', '(J) un cobrador no crea');
  perform kt.afirma(kt.estado('select kt.crea(207, p_actor => 1)') = '42501', '(J) el admin de otra organizacion no crea');
  update kuadra.organizaciones set activa = false where id = kt.o(207);
  perform kt.afirma(kt.estado('select kt.crea(207)') = '42501', '(J) organizacion suspendida no crea');
  update kuadra.organizaciones set activa = true where id = kt.o(207);
  r := kt.crea(207) ->> 'referencia';
  foreach s in array array['anon', 'authenticated'] loop
    if s = 'anon' then perform kt.anon(); else perform kt.como(2); end if;
    perform kt.afirma(kt.estado(format('select kuadra.crear_pago_en_linea(%L, ''negocio'', ''mensual'', 0, %L, false)', kt.o(207), kt.u(2))) = '42501'
      and kt.estado(format('select kuadra.confirmar_pago_en_linea(%L, ''z'', ''APPROVED'', 1, ''COP'', ''x'', false)', r)) = '42501'
      and kt.estado('select count(*) from kuadra.pagos_en_linea') = '42501', '(J) ' || s || ' no crea, no confirma ni lee');
    perform kt.root();
  end loop;

  perform kt.como(2);
  perform kt.afirma(kuadra.estado_pago_en_linea(kt.o(207), r)
                    = jsonb_build_object('estado', 'creado', 'monto', (kt.li(r)).monto), '(J) estado y monto, nada mas');
  perform kt.afirma(kt.estado(format('select kuadra.estado_pago_en_linea(%L, %L)', kt.o(201), r)) = 'P0002',
                    '(J) una referencia ajena no se ve desde otra organizacion propia');
  perform kt.como(1);
  perform kt.afirma(kt.estado(format('select kuadra.estado_pago_en_linea(%L, %L)', kt.o(207), r)) = '42501',
                    '(J) organizacion ajena: sin permiso');
  perform kt.como(3);
  perform kt.afirma(kt.estado(format('select kuadra.estado_pago_en_linea(%L, %L)', kt.o(1), r)) = '42501',
                    '(J) un cobrador no consulta');
  perform kt.root();

  -- datos no validos, inmutabilidad y sin borrado
  perform kt.afirma(kt.estado($q$select kuadra.confirmar_pago_en_linea('KUA-nada', 'z', 'APPROVED', 1, 'COP', 'x', false)$q$) = 'P0002',
                    '(J) intento inexistente: P0002');
  perform kt.afirma(kt.estado(format('select kuadra.confirmar_pago_en_linea(%L, ''z'', ''OTRO'', 1, ''COP'', ''x'', false)', r)) = '22023',
                    '(J) estado desconocido');
  perform kt.afirma(kt.estado(format('delete from kuadra.pagos_en_linea where referencia = %L', r)) = '55000'
                    and kt.estado('truncate kuadra.pagos_en_linea') = '55000', '(J) sin borrado');
  perform kt.afirma(kt.estado(format('update kuadra.pagos_en_linea set monto = 2000 where referencia = %L', r)) = '55000'
                    and kt.estado(format('update kuadra.pagos_en_linea set estado = ''cerrado'' where referencia = %L', r)) = '55000',
                    '(J) datos comerciales inmutables y transiciones');

  -- minimo, credito que cubre todo, plan no disponible y 20 intentos por dia
  perform kt.como(6);
  perform kuadra.plataforma_guardar_plan('{"codigo":"minimo","nombre":"Minimo","rutas_incluidas":1,"precio_mensual":1499,"precio_anual":1500}');
  perform kt.root();
  perform kt.afirma(kt.estado($q$select kt.crea(207, 'minimo')$q$) = '55000'
                    and kt.estado($q$select kt.crea(207, 'minimo', 'anual')$q$) = 'ok', '(J) minimo 1.500 pesos');
  update kuadra.planes set activo = false where codigo = 'minimo';
  perform kt.afirma(kt.estado($q$select kt.crea(207, 'minimo', 'anual')$q$) = '22023', '(J) plan no disponible');
  perform kt.org_vencida(208);
  perform kt.paga(208, 902, 'empresa', 'anual');
  perform kt.afirma(kt.estado($q$select kt.crea(208, 'negocio')$q$) = '55000', '(J) credito que cubre todo: no en linea');
  perform kt.org_vencida(209);
  for i in 1..20 loop
    perform kt.crea(209);
  end loop;
  perform kt.afirma(kt.estado('select kt.crea(209)') = '54000', '(J) maximo 20 intentos en 24 horas');

  -- datos para las carreras de correr.sh
  perform kt.org_vencida(210);
  perform kt.org_vencida(211);
  perform kt.crea(210);
  perform kt.crea(211);
end $$;

do $$
declare v_faltan text;
begin
  select string_agg(l, ',') into v_faltan
    from unnest(array['A','B','C','D','E','F','G','H','I','J']) l
   where not exists (select 1 from kt.log where nombre like '(' || l || ')%');
  if v_faltan is not null then
    raise exception 'FAIL - casos sin ningun ok: %', v_faltan;
  end if;
  raise notice 'RESUMEN: % comprobaciones ok en 10 casos (etapa 8)', (select count(*) from kt.log);
end $$;
