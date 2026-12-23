-- Pruebas de las migraciones de Kuadra (etapa 1). Sin pgTAP: mini framework propio.
-- Cada caso es un bloque DO: imprime "ok - ..." o falla con "FAIL - ...".
-- correr.sh termina con codigo != 0 si aparece cualquier ERROR/FAIL o falta algun caso.
\set ON_ERROR_STOP off
\set VERBOSITY terse
set client_min_messages = notice;

drop schema if exists kt cascade;
create schema kt;
create table kt.log (nombre text not null);
grant usage on schema kt to public;

-- ---------------------------------------------------------------------------
-- Mini framework
-- ---------------------------------------------------------------------------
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

-- Ejecuta SQL y verifica que falle con un mensaje que contenga el patron.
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
                      when 'cred' then '55' when 'cuota' then '66' when 'ses' then '77' when 'pago' then '88'
                      when 'gasto' then '99' else 'ee' end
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
create function kt.service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'service_role', true);
end $$;
create function kt.root() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'none', true);
end $$;

-- Pagos de prueba (se insertan como superusuario/service_role, no como usuario de la API).
create function kt.pago(p_n int, p_credito int, p_sesion int, p_metodo text, p_cuenta text, p_monto bigint,
                        p_ref text default null, p_edad interval default '0', p_modo text default null,
                        p_banco text default 'Bancolombia') returns uuid language plpgsql as $$
declare
  v_ses kuadra.sesiones_caja;
  v_cr  kuadra.creditos;
  v_id  uuid := kt.id('pago', p_n);
begin
  select * into v_ses from kuadra.sesiones_caja where id = kt.id('ses', p_sesion);
  select * into v_cr from kuadra.creditos where id = kt.id('cred', p_credito);
  insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo,
                            cuenta_destino, monto, banco, referencia, estado_verificacion, verificado_por,
                            verificado_en, motivo_rechazo, anulado_en, anulado_por, motivo_anulacion, synced_at)
  values (v_id, v_ses.org_id, v_cr.id, v_cr.cliente_id, v_ses.ruta_id, v_ses.cobrador_id, v_ses.id,
          p_metodo::kuadra.metodo_pago, p_cuenta::kuadra.cuenta_destino, p_monto,
          case when p_metodo = 'digital' then p_banco end, p_ref,
          (case when p_modo in ('rechazado', 'verificado') then p_modo end)::kuadra.estado_verificacion,
          case when p_modo in ('rechazado', 'verificado') then kt.id('user', 1) end,
          case when p_modo in ('rechazado', 'verificado') then now() end,
          case when p_modo = 'rechazado' then 'rechazado de prueba' end,
          case when p_modo = 'anulado' then now() end,
          case when p_modo = 'anulado' then kt.id('user', 1) end,
          case when p_modo = 'anulado' then 'anulado de prueba' end,
          now() - p_edad);
  return v_id;
end $$;

create function kt.asignar(p_pago int, p_cuota int, p_monto bigint) returns void language plpgsql as $$
declare v_p kuadra.pagos;
begin
  select * into v_p from kuadra.pagos where id = kt.id('pago', p_pago);
  insert into kuadra.asignaciones_pago (org_id, pago_id, cuota_id, credito_id, monto)
  values (v_p.org_id, v_p.id, kt.id('cuota', p_cuota), v_p.credito_id, p_monto);
end $$;

-- ---------------------------------------------------------------------------
-- Datos base (como superusuario)
-- ---------------------------------------------------------------------------
do $$
declare i int;
begin
  for i in 1..7 loop
    insert into auth.users (id) values (kt.id('user', i));
  end loop;
  insert into kuadra.organizaciones (id, nombre) values (kt.id('org', 1), 'Org A'), (kt.id('org', 2), 'Org B');
  insert into kuadra.perfiles (id, usuario, nombre) values
    (kt.id('user', 1), 'admin.a', 'Admin A'), (kt.id('user', 2), 'admin.b', 'Admin B'),
    (kt.id('user', 3), 'cobra.a1', 'Cobrador A1'), (kt.id('user', 4), 'multi', 'Multi'),
    (kt.id('user', 5), 'super.a', 'Supervisor A'), (kt.id('user', 6), 'bodega.a', 'Bodeguero A'),
    (kt.id('user', 7), 'plataforma', 'SuperAdmin');
  insert into kuadra.membresias (org_id, perfil_id, rol) values
    (kt.id('org', 1), kt.id('user', 1), 'admin'),
    (kt.id('org', 2), kt.id('user', 2), 'admin'),
    (kt.id('org', 1), kt.id('user', 3), 'cobrador'),
    (kt.id('org', 1), kt.id('user', 4), 'cobrador'),
    (kt.id('org', 2), kt.id('user', 4), 'admin'),
    (kt.id('org', 1), kt.id('user', 5), 'supervisor'),
    (kt.id('org', 1), kt.id('user', 6), 'bodeguero');
  insert into kuadra.plataforma_admins (user_id) values (kt.id('user', 7));
  insert into kuadra.rutas (id, org_id, nombre, cobrador_id) values
    (kt.id('ruta', 1), kt.id('org', 1), 'Ruta A1', kt.id('user', 3)),
    (kt.id('ruta', 2), kt.id('org', 1), 'Ruta A2', kt.id('user', 4)),
    (kt.id('ruta', 3), kt.id('org', 2), 'Ruta B1', null);
  insert into kuadra.ruta_supervisores (org_id, ruta_id, perfil_id)
    values (kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 5));
  insert into kuadra.clientes (id, org_id, ruta_id, nombre, apodo) values
    (kt.id('cli', 1), kt.id('org', 1), kt.id('ruta', 1), 'Cliente A1', 'La Tienda'),
    (kt.id('cli', 2), kt.id('org', 1), kt.id('ruta', 2), 'Cliente A2', 'El Taller'),
    (kt.id('cli', 3), kt.id('org', 2), kt.id('ruta', 3), 'Cliente B1', 'Mini B');
  insert into kuadra.creditos (id, org_id, cliente_id, ruta_id, condiciones, capital, interes_total, total,
                               num_cuotas, fecha_inicio) values
    (kt.id('cred', 1), kt.id('org', 1), kt.id('cli', 1), kt.id('ruta', 1), '{"modalidad":"tasa_fija_capital"}', 25000, 5000, 30000, 3, current_date),
    (kt.id('cred', 2), kt.id('org', 1), kt.id('cli', 2), kt.id('ruta', 2), '{}', 20000, 0, 20000, 1, current_date),
    (kt.id('cred', 3), kt.id('org', 2), kt.id('cli', 3), kt.id('ruta', 3), '{}', 10000, 0, 10000, 1, current_date);
  insert into kuadra.cuotas (id, org_id, credito_id, numero, vencimiento, valor) values
    (kt.id('cuota', 1), kt.id('org', 1), kt.id('cred', 1), 1, current_date + 1, 10000),
    (kt.id('cuota', 2), kt.id('org', 1), kt.id('cred', 1), 2, current_date + 2, 10000),
    (kt.id('cuota', 3), kt.id('org', 1), kt.id('cred', 1), 3, current_date + 3, 10000),
    (kt.id('cuota', 4), kt.id('org', 1), kt.id('cred', 2), 1, current_date + 1, 20000),
    (kt.id('cuota', 5), kt.id('org', 2), kt.id('cred', 3), 1, current_date + 1, 10000);
  insert into kuadra.sesiones_caja (id, org_id, ruta_id, cobrador_id, fecha, base_inicial) values
    (kt.id('ses', 1), kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 3), current_date, 50000),
    (kt.id('ses', 2), kt.id('org', 1), kt.id('ruta', 2), kt.id('user', 4), current_date, 20000),
    (kt.id('ses', 3), kt.id('org', 2), kt.id('ruta', 3), kt.id('user', 2), current_date, 0),
    (kt.id('ses', 4), kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 3), current_date - 1, 100000);
  -- pagos base para lecturas
  perform kt.pago(1, 1, 1, 'efectivo', null, 1000);   -- org A, ruta A1
  perform kt.pago(2, 2, 2, 'efectivo', null, 2000);   -- org A, ruta A2
  perform kt.pago(3, 3, 3, 'efectivo', null, 3000);   -- org B, ruta B1
  perform kt.asignar(2, 4, 2000);
  insert into kuadra.gastos (org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto)
    values (kt.id('org', 1), kt.id('ses', 1), kt.id('ruta', 1), kt.id('user', 3), 'alimentacion', 500);
end $$;

-- ---------------------------------------------------------------------------
-- (a) aislamiento entre organizaciones
-- ---------------------------------------------------------------------------
do $$ begin
  perform kt.como(1);
  perform kt.afirma(kt.n('select count(*) from kuadra.clientes') = 2, '(a) admin A ve solo los 2 clientes de A');
  perform kt.afirma(kt.n('select count(*) from kuadra.pagos') = 2, '(a) admin A ve solo pagos de A');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.clientes where org_id = %L', kt.id('org', 2))) = 0, '(a) admin A no ve clientes de B');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.organizaciones where id = %L', kt.id('org', 2))) = 0, '(a) admin A no ve la organizacion B');
  perform kt.falla(format('insert into kuadra.clientes (org_id, ruta_id, nombre) values (%L, %L, %L)', kt.id('org', 2), kt.id('ruta', 3), 'Intruso'),
                   'row-level security', '(a) admin A no inserta clientes en B');
  perform kt.falla(format('insert into kuadra.rutas (org_id, nombre) values (%L, %L)', kt.id('org', 2), 'Ruta intrusa'),
                   'row-level security', '(a) admin A no inserta rutas en B');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,%L,1000)',
                   kt.id('org', 2), kt.id('cred', 3), kt.id('cli', 3), kt.id('ruta', 3), kt.id('user', 2), kt.id('ses', 3), 'efectivo'),
                   'row-level security', '(a) admin A no inserta pagos en B');
  perform kt.falla(format('select kuadra.anular_pago(%L, %L)', kt.id('pago', 3), 'intento'), 'sin permiso', '(a) admin A no anula pagos de B');
  perform kt.falla(format('select kuadra.verificar_cadena_auditoria(%L)', kt.id('org', 2)), 'Sin permiso', '(a) admin A no verifica auditoria de B');
  perform kt.afirma(kt.n('select count(*) from kuadra.auditoria') > 0
                    and kt.n(format('select count(*) from kuadra.auditoria where org_id = %L', kt.id('org', 2))) = 0, '(a) admin A ve auditoria solo de A');
  perform kt.root();
  -- FK compuestas: no se mezclan organizaciones aunque se use service_role/superusuario
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,%L,1000)',
                   kt.id('org', 1), kt.id('cred', 3), kt.id('cli', 3), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1), 'efectivo'),
                   'foreign key', '(a) FK compuesta impide pago de A sobre credito de B');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,%L,1000)',
                   kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 2), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1), 'efectivo'),
                   'foreign key', '(a) FK compuesta impide pago con credito de otro cliente');
  perform kt.falla(format('insert into kuadra.creditos (org_id, cliente_id, ruta_id, condiciones, capital, interes_total, total, num_cuotas, fecha_inicio) values (%L,%L,%L,%L,1000,0,1000,1,current_date)',
                   kt.id('org', 1), kt.id('cli', 3), kt.id('ruta', 1), '{}'),
                   'foreign key', '(a) FK compuesta impide credito de A sobre cliente de B');
end $$;

-- ---------------------------------------------------------------------------
-- (b) cobrador solo ve su ruta
-- ---------------------------------------------------------------------------
do $$
declare v_id uuid := kt.id('pago', 501);
begin
  perform kt.como(3);
  perform kt.afirma(kt.n('select count(*) from kuadra.clientes') = 1, '(b) cobrador A1 ve solo 1 cliente');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.clientes where id = %L', kt.id('cli', 2))) = 0, '(b) cobrador A1 no ve cliente de ruta A2');
  perform kt.afirma(kt.n('select count(*) from kuadra.pagos where ruta_id <> ' || quote_literal(kt.id('ruta', 1))) = 0
                    and kt.n('select count(*) from kuadra.pagos') >= 1, '(b) cobrador A1 ve solo pagos de su ruta');
  perform kt.afirma(kt.n('select count(*) from kuadra.rutas') = 1, '(b) cobrador A1 ve solo su ruta');
  perform kt.afirma(kt.n('select count(*) from kuadra.creditos') = 1, '(b) cobrador A1 ve solo creditos de su ruta');
  perform kt.afirma(kt.n('select count(*) from kuadra.cuotas') = 3, '(b) cobrador A1 ve solo cuotas de su ruta');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,%L,1000)',
                   kt.id('org', 1), kt.id('cred', 2), kt.id('cli', 2), kt.id('ruta', 2), kt.id('user', 3), kt.id('ses', 2), 'efectivo'),
                   'row-level security', '(b) cobrador A1 no registra pagos en ruta A2');
  perform kt.falla(format('insert into kuadra.clientes (org_id, ruta_id, nombre) values (%L, %L, %L)', kt.id('org', 1), kt.id('ruta', 2), 'Otro'),
                   'row-level security', '(b) cobrador A1 no crea clientes en ruta A2');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,%L,1000)',
                   kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 4), kt.id('ses', 1), 'efectivo'),
                   'row-level security', '(b) cobrador no registra pagos a nombre de otro cobrador');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,%L,1000)',
                   kt.id('org', 1), kt.id('cred', 2), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1), 'efectivo'),
                   'row-level security', '(b) el credito del pago debe ser de la ruta del pago');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto, estado_verificacion) values (%L,%L,%L,%L,%L,%L,%L,1000,%L)',
                   kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1), 'digital', 'verificado'),
                   'row-level security', '(b) cobrador no se auto-verifica un pago');
  execute format('insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,%L,%L,1500)',
                 v_id, kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1), 'efectivo');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.pagos where id = %L', v_id)) = 1, '(b) cobrador A1 registra un pago en su ruta');
  -- idempotencia del cliente: ON CONFLICT (id) DO NOTHING
  execute format('insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,%L,%L,1500) on conflict (id) do nothing',
                 v_id, kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1), 'efectivo');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.pagos where id = %L', v_id)) = 1, '(b) reintento ON CONFLICT DO NOTHING no duplica');
  -- synced_at lo fija el servidor aunque el cliente mande otro valor
  execute format('insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto, synced_at) values (%L,%L,%L,%L,%L,%L,%L,%L,1600, now() + interval ''1 day'')',
                 kt.id('pago', 502), kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1), 'efectivo');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.pagos where id = %L and synced_at <= now()', kt.id('pago', 502))) = 1, '(b) synced_at lo fija el servidor');
  -- cobrador: no crea creditos, cuotas, asignaciones ni sesiones; solo entrega_parcial
  perform kt.falla(format('insert into kuadra.creditos (org_id, cliente_id, ruta_id, condiciones, capital, interes_total, total, num_cuotas, fecha_inicio) values (%L,%L,%L,%L,1000,0,1000,1,current_date)',
                   kt.id('org', 1), kt.id('cli', 1), kt.id('ruta', 1), '{}'), 'permission denied', '(b) cobrador no inserta creditos directamente');
  perform kt.falla(format('insert into kuadra.asignaciones_pago (org_id, pago_id, cuota_id, credito_id, monto) values (%L,%L,%L,%L,500)',
                   kt.id('org', 1), v_id, kt.id('cuota', 1), kt.id('cred', 1)), 'permission denied', '(b) cobrador no inserta asignaciones');
  perform kt.falla(format('insert into kuadra.sesiones_caja (org_id, ruta_id, cobrador_id, fecha) values (%L,%L,%L,current_date + 5)',
                   kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 3)), 'row-level security', '(b) cobrador no abre sesiones de caja');
  execute format('insert into kuadra.movimientos_caja (org_id, sesion_caja_id, ruta_id, tipo, monto) values (%L,%L,%L,%L,1000)',
                 kt.id('org', 1), kt.id('ses', 1), kt.id('ruta', 1), 'entrega_parcial');
  perform kt.ok('(b) cobrador registra entrega_parcial');
  perform kt.falla(format('insert into kuadra.movimientos_caja (org_id, sesion_caja_id, ruta_id, tipo, monto) values (%L,%L,%L,%L,1000)',
                   kt.id('org', 1), kt.id('ses', 1), kt.id('ruta', 1), 'inyeccion'), 'row-level security', '(b) cobrador no registra inyecciones');
  perform kt.falla(format('insert into kuadra.movimientos_caja (org_id, sesion_caja_id, ruta_id, tipo, monto) values (%L,%L,%L,%L,1000)',
                   kt.id('org', 1), kt.id('ses', 1), kt.id('ruta', 1), 'desembolso_credito'), 'row-level security', '(b) cobrador no registra desembolsos');
  perform kt.falla(format('insert into kuadra.clientes (org_id, ruta_id, nombre, cupo) values (%L,%L,%L,5000000)', kt.id('org', 1), kt.id('ruta', 1), 'Con cupo'),
                   'row-level security', '(b) cobrador no fija cupo al crear clientes');
  execute format('insert into kuadra.clientes (org_id, ruta_id, nombre, apodo) values (%L,%L,%L,%L)', kt.id('org', 1), kt.id('ruta', 1), 'Nuevo Cliente', 'Nuevo');
  perform kt.ok('(b) cobrador crea clientes en su ruta');
end $$;

-- ---------------------------------------------------------------------------
-- (c) una persona con membresias distintas en A (cobrador) y B (admin)
-- ---------------------------------------------------------------------------
do $$ begin
  perform kt.como(4);
  perform kt.afirma(kuadra.rol_en(kt.id('org', 1)) = 'cobrador' and kuadra.rol_en(kt.id('org', 2)) = 'admin', '(c) roles distintos por organizacion');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.clientes where org_id = %L', kt.id('org', 1))) = 1, '(c) en A (cobrador) ve solo su ruta');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.clientes where org_id = %L', kt.id('org', 2))) = 1, '(c) en B (admin) ve los clientes de B');
  perform kt.afirma(kt.n('select count(*) from kuadra.organizaciones') = 2, '(c) ve ambas organizaciones');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.pagos where org_id = %L', kt.id('org', 1))) = 1
                    and kt.n(format('select count(*) from kuadra.pagos where org_id = %L', kt.id('org', 2))) = 1, '(c) pagos: solo su ruta en A, todos en B');
  perform kt.falla(format('insert into kuadra.rutas (org_id, nombre) values (%L, %L)', kt.id('org', 1), 'No soy admin en A'),
                   'row-level security', '(c) en A no crea rutas (es cobrador)');
  execute format('insert into kuadra.rutas (org_id, nombre) values (%L, %L)', kt.id('org', 2), 'Ruta B2');
  perform kt.ok('(c) en B (admin) crea rutas');
  execute format('insert into kuadra.clientes (org_id, ruta_id, nombre, creado_por) values (%L,%L,%L,%L)', kt.id('org', 1), kt.id('ruta', 2), 'Cliente de Multi', kt.id('user', 4));
  perform kt.ok('(c) en A (cobrador) crea clientes en su ruta');
  perform kt.falla(format('insert into kuadra.clientes (org_id, ruta_id, nombre) values (%L,%L,%L)', kt.id('org', 1), kt.id('ruta', 1), 'Ruta ajena'),
                   'row-level security', '(c) en A no crea clientes en ruta ajena');
  perform kt.falla(format('select kuadra.cerrar_sesion_caja(%L, 0)', kt.id('ses', 2)), 'sin permiso', '(c) en A (cobrador) no cierra caja');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.sesiones_caja where org_id = %L', kt.id('org', 2))) = 1, '(c) en B ve sesiones de caja');
end $$;

-- ---------------------------------------------------------------------------
-- (d) DELETE / TRUNCATE prohibidos incluso para service_role y superusuario
-- ---------------------------------------------------------------------------
do $$ begin
  perform kt.root();
  perform kt.falla(format('delete from kuadra.pagos where id = %L', kt.id('pago', 1)), 'Prohibido', '(d) DELETE de un pago como superusuario');
  perform kt.falla('delete from kuadra.pagos', 'Prohibido', '(d) DELETE masivo de pagos como superusuario');
  perform kt.falla('truncate kuadra.pagos cascade', 'Prohibido', '(d) TRUNCATE de pagos (CASCADE)');
  perform kt.falla('delete from kuadra.asignaciones_pago', 'Prohibido', '(d) DELETE de asignaciones_pago');
  perform kt.falla('delete from kuadra.auditoria', 'Prohibido', '(d) DELETE de auditoria');
  perform kt.falla('update kuadra.auditoria set accion = ''x''', 'inmutable', '(d) UPDATE de auditoria');
  perform kt.falla('truncate kuadra.auditoria', 'inmutable', '(d) TRUNCATE de auditoria');
  perform kt.falla('delete from kuadra.sesiones_caja', 'Prohibido', '(d) DELETE de sesiones_caja');
  perform kt.falla('delete from kuadra.creditos', 'Prohibido', '(d) DELETE de creditos');
  perform kt.falla('delete from kuadra.cuotas', 'Prohibido', '(d) DELETE de cuotas');
  perform kt.falla('delete from kuadra.gastos', 'Prohibido', '(d) DELETE de gastos');
  perform kt.falla('delete from kuadra.movimientos_caja', 'Prohibido', '(d) DELETE de movimientos_caja');
  set local session_replication_role = replica;
  perform kt.falla(format('delete from kuadra.pagos where id = %L', kt.id('pago', 1)), 'Prohibido', '(d) DELETE falla aun con session_replication_role=replica');
  set local session_replication_role = origin;
  perform kt.service();
  perform kt.falla(format('delete from kuadra.pagos where id = %L', kt.id('pago', 1)), 'Prohibido', '(d) DELETE de pagos como service_role');
  perform kt.falla('delete from kuadra.asignaciones_pago', 'Prohibido', '(d) DELETE de asignaciones como service_role');
  perform kt.falla('truncate kuadra.pagos cascade', 'Prohibido', '(d) TRUNCATE como service_role');
  perform kt.root();
  perform kt.afirma(kt.n('select count(*) from kuadra.pagos') >= 3, '(d) los pagos siguen intactos');
end $$;

-- ---------------------------------------------------------------------------
-- (e) UPDATE directo prohibido a authenticated; columnas inmutables
-- ---------------------------------------------------------------------------
do $$ begin
  perform kt.como(3);
  perform kt.falla(format('update kuadra.pagos set monto = 1 where id = %L', kt.id('pago', 1)), 'permission denied', '(e) cobrador no actualiza monto de pagos');
  perform kt.falla(format('update kuadra.pagos set anulado_en = now() where id = %L', kt.id('pago', 1)), 'permission denied', '(e) cobrador no anula por UPDATE directo');
  perform kt.falla(format('update kuadra.cuotas set valor = 1 where id = %L', kt.id('cuota', 1)), 'permission denied', '(e) cobrador no actualiza cuotas');
  perform kt.falla('update kuadra.sesiones_caja set base_inicial = 0', 'permission denied', '(e) cobrador no actualiza sesiones');
  perform kt.falla('update kuadra.creditos set estado = ''anulado''', 'permission denied', '(e) cobrador no actualiza creditos');
  perform kt.falla('update kuadra.gastos set rechazado = true', 'permission denied', '(e) cobrador no actualiza gastos');
  perform kt.falla('update kuadra.auditoria set accion = ''x''', 'permission denied', '(e) cobrador no actualiza auditoria');
  perform kt.como(1);
  perform kt.falla(format('update kuadra.pagos set monto = 1 where id = %L', kt.id('pago', 1)), 'permission denied', '(e) admin tampoco actualiza monto de pagos');
  perform kt.falla(format('update kuadra.pagos set estado_verificacion = ''verificado'' where id = %L', kt.id('pago', 1)), 'permission denied', '(e) admin no verifica por UPDATE directo');
  perform kt.root();
  perform kt.service();
  perform kt.falla(format('update kuadra.pagos set monto = 1 where id = %L', kt.id('pago', 1)), 'inmutables', '(e) ni service_role cambia el monto de un pago');
  perform kt.falla(format('update kuadra.pagos set credito_id = %L where id = %L', kt.id('cred', 2), kt.id('pago', 1)), 'inmutables', '(e) ni service_role cambia el credito de un pago');
  perform kt.falla(format('update kuadra.cuotas set valor = 1 where id = %L', kt.id('cuota', 1)), 'inmutables', '(e) ni service_role cambia una cuota');
  perform kt.falla(format('update kuadra.asignaciones_pago set monto = 1 where pago_id = %L', kt.id('pago', 2)), 'inmutables', '(e) ni service_role cambia una asignacion');
  perform kt.falla(format('update kuadra.creditos set capital = 1 where id = %L', kt.id('cred', 1)), 'inmutables', '(e) ni service_role cambia el capital de un credito');
end $$;

-- ---------------------------------------------------------------------------
-- (f) referencias duplicadas
-- ---------------------------------------------------------------------------
do $$
declare
  c_ins constant text := 'insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, cuenta_destino, monto, banco, referencia) values (%L,%L,%L,%L,%L,%L,%L,''digital'',''negocio'',1000,%L,%L)';
begin
  perform kt.como(3);
  execute format(c_ins, kt.id('pago', 601), kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1), 'Bancolombia', 'ABC-123');
  perform kt.afirma((select estado_verificacion from kuadra.pagos where id = kt.id('pago', 601)) = 'por_verificar', '(f) pago digital nace por_verificar');
  perform kt.afirma((select referencia_normalizada from kuadra.pagos where id = kt.id('pago', 601)) = 'ABC123', '(f) referencia normalizada ABC123');
  perform kt.falla(format(c_ins, kt.id('pago', 602), kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1), 'Bancolombia', 'abc 123'),
                   'pagos_referencia_uq', '(f) "abc 123" duplica "ABC-123" en el mismo banco');
  perform kt.falla(format(c_ins, kt.id('pago', 602), kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1), ' bancolombia ', 'abc-123'),
                   'pagos_referencia_uq', '(f) el banco se compara sin mayusculas ni espacios');
  execute format(c_ins, kt.id('pago', 603), kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1), 'Nequi', 'ABC-123');
  perform kt.ok('(f) misma referencia en otro banco se permite');
  -- rechazar la primera libera la referencia
  perform kt.como(1);
  perform kt.falla(format('select kuadra.verificar_pago(%L, false, null)', kt.id('pago', 601)), 'motivo', '(f) rechazar exige motivo');
  perform kuadra.verificar_pago(kt.id('pago', 601), false, 'No ingreso al banco'); perform kt.ok('(f) admin rechaza el primer pago');
  perform kt.como(3);
  execute format(c_ins, kt.id('pago', 602), kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1), 'Bancolombia', 'abc 123');
  perform kt.ok('(f) tras rechazar la primera, la referencia se permite');
  perform kt.falla(format(c_ins, kt.id('pago', 604), kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1), 'Bancolombia', 'ABC123'),
                   'pagos_referencia_uq', '(f) la nueva referencia vuelve a estar protegida');
  -- el indice es por organizacion: otra organizacion puede usar la misma referencia
  perform kt.root();
  insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, cuenta_destino, monto, banco, referencia)
  values (kt.id('org', 2), kt.id('cred', 3), kt.id('cli', 3), kt.id('ruta', 3), kt.id('user', 2), kt.id('ses', 3), 'digital', 'negocio', 1000, 'Bancolombia', 'ABC-123');
  perform kt.ok('(f) la misma referencia en otra organizacion se permite');
end $$;

-- ---------------------------------------------------------------------------
-- (g) cuenta_destino obligatoria si digital, nula si efectivo
-- ---------------------------------------------------------------------------
do $$ begin
  perform kt.root();
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,''digital'',1000)',
                   kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1)),
                   'pagos_cuenta_destino_chk', '(g) digital sin cuenta_destino falla');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, cuenta_destino, monto) values (%L,%L,%L,%L,%L,%L,''efectivo'',''negocio'',1000)',
                   kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1)),
                   'pagos_cuenta_destino_chk', '(g) efectivo con cuenta_destino falla');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,''efectivo'',0)',
                   kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1)),
                   'monto', '(g) monto debe ser > 0');
  perform kt.afirma((select estado_verificacion from kuadra.pagos where id = kt.id('pago', 1)) = 'no_aplica', '(g) efectivo nace no_aplica');
end $$;

-- ---------------------------------------------------------------------------
-- (h) anular_pago: ventana de anulacion con hora del servidor
-- ---------------------------------------------------------------------------
do $$ begin
  perform kt.root();
  perform kt.pago(701, 1, 1, 'efectivo', null, 10000);                          -- reciente
  perform kt.asignar(701, 3, 10000);
  perform kt.pago(702, 1, 1, 'efectivo', null, 5000, null, interval '11 minutes'); -- fuera de ventana (10 min)
  perform kt.pago(703, 1, 1, 'efectivo', null, 4000, null, interval '11 minutes');
  perform kt.afirma((select estado from kuadra.saldos_cuota where cuota_id = kt.id('cuota', 3)) = 'pagada', '(h) cuota 3 pagada antes de anular');
  perform kt.como(3);
  perform kt.falla(format('select kuadra.anular_pago(%L, %L)', kt.id('pago', 701), ' '), 'motivo', '(h) anular exige motivo');
  perform kuadra.anular_pago(kt.id('pago', 701), 'Error de digitacion'); perform kt.ok('(h) cobrador anula su pago dentro de la ventana');
  perform kt.afirma((select anulado_en is not null and motivo_anulacion = 'Error de digitacion' and anulado_por = kt.id('user', 3) from kuadra.pagos where id = kt.id('pago', 701)), '(h) el pago queda anulado con motivo y actor');
  perform kt.afirma((select count(*) from kuadra.asignaciones_pago where pago_id = kt.id('pago', 701) and revertida_en is null) = 0, '(h) se revierten las asignaciones');
  perform kt.afirma((select saldo from kuadra.saldos_cuota where cuota_id = kt.id('cuota', 3)) = 10000, '(h) saldos_cuota restaura el saldo tras anular');
  perform kt.falla(format('select kuadra.anular_pago(%L, %L)', kt.id('pago', 701), 'otra vez'), 'ya esta anulado', '(h) no se anula dos veces');
  perform kt.falla(format('select kuadra.anular_pago(%L, %L)', kt.id('pago', 702), 'tarde'), 'ventana', '(h) cobrador no anula fuera de la ventana');
  perform kt.como(4);
  perform kt.falla(format('select kuadra.anular_pago(%L, %L)', kt.id('pago', 703), 'ajeno'), 'sin permiso', '(h) otro cobrador no anula pagos ajenos');
  perform kt.como(5);
  perform kt.falla(format('select kuadra.anular_pago(%L, %L)', kt.id('pago', 703), 'supervisor'), 'sin permiso', '(h) supervisor no anula (lo hace el admin)');
  perform kt.root();
  -- la ventana es configurable por organizacion
  update kuadra.organizaciones set config = '{"ventana_anulacion_min": 15}' where id = kt.id('org', 1);
  perform kt.como(3);
  perform kuadra.anular_pago(kt.id('pago', 702), 'Con ventana de 15 min'); perform kt.ok('(h) la ventana configurada (15 min) se respeta');
  perform kt.root();
  update kuadra.organizaciones set config = '{}' where id = kt.id('org', 1);
  perform kt.como(1);
  perform kuadra.anular_pago(kt.id('pago', 703), 'Admin anula fuera de ventana'); perform kt.ok('(h) admin anula fuera de la ventana');
  perform kt.como(2);
  perform kt.falla(format('select kuadra.anular_pago(%L, %L)', kt.id('pago', 1), 'otra org'), 'sin permiso', '(h) admin de otra organizacion no anula');
  perform kt.root();
  perform kt.afirma((select count(*) from kuadra.auditoria where accion = 'anular_pago' and tabla = 'pagos') = 3, '(h) cada anulacion deja auditoria');
end $$;

-- ---------------------------------------------------------------------------
-- (i) verificar_pago: rechazo revierte solo las asignaciones de ese pago
-- ---------------------------------------------------------------------------
do $$ begin
  perform kt.root();
  perform kt.pago(801, 1, 1, 'digital', 'negocio', 10000, 'REF-I-1');
  perform kt.asignar(801, 1, 10000);
  perform kt.pago(802, 1, 1, 'efectivo', null, 10000);
  perform kt.asignar(802, 2, 10000);
  perform kt.como(1);
  perform kt.afirma((select estado from kuadra.saldos_cuota where cuota_id = kt.id('cuota', 1)) = 'pagada'
                    and (select estado from kuadra.saldos_cuota where cuota_id = kt.id('cuota', 2)) = 'pagada', '(i) cuotas 1 y 2 pagadas antes del rechazo');
  perform kt.como(3);
  perform kt.falla(format('select kuadra.verificar_pago(%L, true, null)', kt.id('pago', 801)), 'sin permiso', '(i) cobrador no verifica');
  perform kt.como(2);
  perform kt.falla(format('select kuadra.verificar_pago(%L, true, null)', kt.id('pago', 801)), 'sin permiso', '(i) admin de otra organizacion no verifica');
  perform kt.como(5);
  perform kt.falla(format('select kuadra.verificar_pago(%L, false, null)', kt.id('pago', 801)), 'motivo', '(i) rechazar exige motivo');
  perform kt.falla(format('select kuadra.verificar_pago(%L, true, null)', kt.id('pago', 802)), 'pendiente de verificacion', '(i) un pago en efectivo no se verifica');
  perform kuadra.verificar_pago(kt.id('pago', 801), false, 'Comprobante adulterado'); perform kt.ok('(i) supervisor de la ruta rechaza el pago');
  perform kt.como(1);
  perform kt.afirma((select estado from kuadra.saldos_cuota where cuota_id = kt.id('cuota', 1)) = 'pendiente'
                    and (select saldo from kuadra.saldos_cuota where cuota_id = kt.id('cuota', 1)) = 10000, '(i) saldos_cuota restaura la deuda de la cuota 1');
  perform kt.afirma((select estado from kuadra.saldos_cuota where cuota_id = kt.id('cuota', 2)) = 'pagada', '(i) la cuota 2 (otro pago) sigue pagada');
  perform kt.afirma((select count(*) from kuadra.asignaciones_pago where pago_id = kt.id('pago', 801) and revertida_en is not null) = 1
                    and (select count(*) from kuadra.asignaciones_pago where pago_id = kt.id('pago', 802) and revertida_en is null) = 1, '(i) solo se revierten las asignaciones del pago rechazado');
  perform kt.afirma((select estado_verificacion = 'rechazado' and motivo_rechazo = 'Comprobante adulterado' from kuadra.pagos where id = kt.id('pago', 801)), '(i) el pago queda rechazado con motivo');
  perform kt.falla(format('select kuadra.verificar_pago(%L, true, null)', kt.id('pago', 801)), 'pendiente de verificacion', '(i) un pago rechazado no se reabre');
  perform kt.root();
  perform kt.pago(803, 1, 1, 'digital', 'negocio', 3000, 'REF-I-2');
  perform kt.como(1);
  perform kuadra.verificar_pago(kt.id('pago', 803), true, null); perform kt.ok('(i) admin aprueba un pago');
  perform kt.afirma((select estado_verificacion = 'verificado' and verificado_por = kt.id('user', 1) from kuadra.pagos where id = kt.id('pago', 803)), '(i) el pago queda verificado');
  perform kt.afirma((select count(*) from kuadra.auditoria where accion in ('rechazar_pago', 'verificar_pago')
                                                              and fila_id in (kt.id('pago', 801), kt.id('pago', 803))) = 2, '(i) verificar y rechazar dejan auditoria');
  perform kt.como(3);
  perform kt.falla(format('select kuadra.anular_pago(%L, %L)', kt.id('pago', 803), 'cobrador'), 'verificado', '(i) cobrador no anula un pago ya verificado');
end $$;

-- ---------------------------------------------------------------------------
-- (j) cierre de caja con escenario mixto
-- ---------------------------------------------------------------------------
do $$
declare v_g uuid;
begin
  perform kt.root();
  -- sesion 4: base 100.000
  perform kt.pago(901, 1, 4, 'efectivo', null, 50000);                                  -- suma
  perform kt.pago(902, 1, 4, 'efectivo', null, 20000, null, '0', 'anulado');            -- anulado: no suma
  perform kt.pago(903, 1, 4, 'digital', 'negocio', 30000, 'J-NEG');                     -- al negocio: NO suma
  perform kt.pago(904, 1, 4, 'digital', 'cobrador', 15000, 'J-COB');                    -- cuenta del cobrador: SI suma
  perform kt.pago(905, 1, 4, 'digital', 'cobrador', 5000, 'J-COB-R', '0', 'rechazado'); -- rechazado: no suma
  insert into kuadra.gastos (org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto)
    values (kt.id('org', 1), kt.id('ses', 4), kt.id('ruta', 1), kt.id('user', 3), 'gasolina', 8000);        -- aprobado (bajo tope)
  insert into kuadra.gastos (org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto, rechazado)
    values (kt.id('org', 1), kt.id('ses', 4), kt.id('ruta', 1), kt.id('user', 3), 'peaje', 4000, true);     -- rechazado
  insert into kuadra.gastos (org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto, requiere_aprobacion, foto_recibo_path, aprobado_por, aprobado_en)
    values (kt.id('org', 1), kt.id('ses', 4), kt.id('ruta', 1), kt.id('user', 3), 'mantenimiento', 3000, true, 'recibos/1.webp', kt.id('user', 1), now()); -- aprobado explicitamente
  insert into kuadra.movimientos_caja (org_id, sesion_caja_id, ruta_id, tipo, monto) values
    (kt.id('org', 1), kt.id('ses', 4), kt.id('ruta', 1), 'inyeccion', 10000),
    (kt.id('org', 1), kt.id('ses', 4), kt.id('ruta', 1), 'entrega_parcial', 25000),
    (kt.id('org', 1), kt.id('ses', 4), kt.id('ruta', 1), 'desembolso_credito', 40000),
    (kt.id('org', 1), kt.id('ses', 4), kt.id('ruta', 1), 'base_inicial', 7777);              -- no se suma (la base es la columna)
  -- gasto pendiente de aprobacion bloquea el cierre
  v_g := kt.id('gasto', 1);
  insert into kuadra.gastos (id, org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto, requiere_aprobacion, foto_recibo_path)
    values (v_g, kt.id('org', 1), kt.id('ses', 4), kt.id('ruta', 1), kt.id('user', 3), 'otros', 2000, true, 'recibos/2.webp');

  perform kt.como(3);
  perform kt.falla(format('select * from kuadra.cerrar_sesion_caja(%L, 97000)', kt.id('ses', 4)), 'sin permiso', '(j) cobrador no cierra la caja');
  perform kt.como(2);
  perform kt.falla(format('select * from kuadra.cerrar_sesion_caja(%L, 97000)', kt.id('ses', 4)), 'sin permiso', '(j) admin de otra organizacion no cierra');
  perform kt.como(5);
  perform kt.falla(format('select * from kuadra.cerrar_sesion_caja(%L, 97000)', kt.id('ses', 4)), 'pendiente', '(j) no se cierra con gastos pendientes');
  perform kt.como(3);
  perform kt.falla(format('select kuadra.resolver_gasto(%L, true)', v_g), 'sin permiso', '(j) cobrador no aprueba gastos');
  perform kt.como(5);
  perform kuadra.resolver_gasto(v_g, false); perform kt.ok('(j) supervisor rechaza el gasto pendiente');
  perform kt.falla(format('select kuadra.resolver_gasto(%L, true)', v_g), 'pendiente', '(j) un gasto resuelto no se vuelve a resolver');
  perform kt.afirma((select o_esperado from kuadra.cerrar_sesion_caja(kt.id('ses', 4), 97000)) = 99000, '(j) efectivo esperado = 99.000');
  perform kt.root();
  perform kt.afirma((select efectivo_esperado = 99000 and efectivo_contado = 97000 and diferencia = -2000 and estado = 'cerrada'
                            and cerrada_por = kt.id('user', 5) and cerrada_en is not null
                     from kuadra.sesiones_caja where id = kt.id('ses', 4)), '(j) diferencia = contado - esperado = -2.000, sesion cerrada');
  perform kt.como(5);
  perform kt.falla(format('select * from kuadra.cerrar_sesion_caja(%L, 1)', kt.id('ses', 4)), 'ya esta cerrada', '(j) no se cierra dos veces');
  -- sesion cerrada: congelada
  perform kt.falla(format('select kt.pago(950, 1, 4, ''efectivo'', null, 1000)'), 'cerrada', '(j) superusuario no inserta pagos en sesion cerrada');
  perform kt.service();
  perform kt.falla(format('select kt.pago(951, 1, 4, ''efectivo'', null, 1000)'), 'cerrada', '(j) service_role no inserta pagos en sesion cerrada');
  perform kt.root();
  perform kt.falla(format('insert into kuadra.gastos (org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto) values (%L,%L,%L,%L,''x'',100)',
                   kt.id('org', 1), kt.id('ses', 4), kt.id('ruta', 1), kt.id('user', 3)), 'cerrada', '(j) no se insertan gastos en sesion cerrada');
  perform kt.falla(format('insert into kuadra.movimientos_caja (org_id, sesion_caja_id, ruta_id, tipo, monto) values (%L,%L,%L,''inyeccion'',100)',
                   kt.id('org', 1), kt.id('ses', 4), kt.id('ruta', 1)), 'cerrada', '(j) no se insertan movimientos en sesion cerrada');
  perform kt.como(3);
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,''efectivo'',1000)',
                   kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 4)),
                   'cerrada', '(j) cobrador no inserta pagos en sesion cerrada');
  perform kt.como(1);
  perform kt.falla(format('select kuadra.anular_pago(%L, ''tarde'')', kt.id('pago', 901)), 'cerrada', '(j) ni el admin anula pagos de una sesion cerrada');
  perform kt.root();
  perform kt.falla(format('update kuadra.sesiones_caja set efectivo_contado = 1 where id = %L', kt.id('ses', 4)), 'cerrada', '(j) la sesion cerrada no se modifica');
  perform kt.falla(format('update kuadra.pagos set anulado_en = now(), anulado_por = %L, motivo_anulacion = ''x'' where id = %L', kt.id('user', 1), kt.id('pago', 901)),
                   'cerrada', '(j) los pagos de una sesion cerrada no se modifican');
  -- excepcion: verificar un pago digital al NEGOCIO no altera el efectivo de la sesion cerrada
  perform kt.como(1);
  perform kuadra.verificar_pago(kt.id('pago', 903), true, null); perform kt.ok('(j) se puede verificar un pago a cuenta del negocio tras el cierre');
  -- etapa 5 (decision del producto): tambien se resuelve el digital a cuenta del cobrador; el arqueo no
  -- cambia y, como el cobrador respondio por ese valor (faltante descontado), se le reintegra al confirmarlo.
  perform kt.falla(format('select kuadra.verificar_pago(%L, false, ''x'')', kt.id('pago', 904)), 'Confirma el reintegro',
                   '(j) rechazar tras el cierre exige confirmar el reintegro');
  perform kuadra.verificar_pago(kt.id('pago', 904), false, 'x', 15000);
  perform kt.afirma((select efectivo_esperado = 99000 and efectivo_contado = 97000 and diferencia = -2000 and estado = 'cerrada'
                       from kuadra.sesiones_caja where id = kt.id('ses', 4)), '(j) rechazarlo tras el cierre no altera el arqueo cerrado');
  perform kt.afirma((select count(*) from kuadra.cuenta_cobrador where pago_id = kt.id('pago', 904) and tipo = 'abono'
                       and origen = 'reintegro_rechazo_post_cierre' and monto = 15000) = 1, '(j) y registra el reintegro de 15.000 al cobrador');
end $$;

-- ---------------------------------------------------------------------------
-- (k) bodeguero: sin pagos, cajas ni saldos de cartera
-- ---------------------------------------------------------------------------
do $$ begin
  perform kt.root();
  perform kt.afirma(kt.n('select count(*) from kuadra.pagos') > 0 and kt.n('select count(*) from kuadra.sesiones_caja') > 0, '(k) hay datos para ocultar');
  perform kt.como(6);
  perform kt.afirma(kuadra.rol_en(kt.id('org', 1)) = 'bodeguero', '(k) rol bodeguero');
  perform kt.afirma(kt.n('select count(*) from kuadra.pagos') = 0, '(k) bodeguero no lee pagos');
  perform kt.afirma(kt.n('select count(*) from kuadra.sesiones_caja') = 0, '(k) bodeguero no lee sesiones_caja');
  perform kt.afirma(kt.n('select count(*) from kuadra.saldos_cuota') = 0, '(k) bodeguero no lee saldos_cuota');
  perform kt.afirma(kt.n('select count(*) from kuadra.creditos') = 0 and kt.n('select count(*) from kuadra.cuotas') = 0
                    and kt.n('select count(*) from kuadra.asignaciones_pago') = 0, '(k) bodeguero no lee creditos, cuotas ni asignaciones');
  perform kt.afirma(kt.n('select count(*) from kuadra.gastos') = 0 and kt.n('select count(*) from kuadra.movimientos_caja') = 0
                    and kt.n('select count(*) from kuadra.clientes') = 0 and kt.n('select count(*) from kuadra.auditoria') = 0, '(k) bodeguero no lee gastos, movimientos, clientes ni auditoria');
  perform kt.afirma(kt.n('select count(*) from kuadra.rutas') > 0, '(k) bodeguero ve las rutas (para despachar)');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,''efectivo'',1000)',
                   kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1)),
                   'row-level security', '(k) bodeguero no inserta pagos');
end $$;

-- ---------------------------------------------------------------------------
-- (l) SuperAdmin y concesiones de soporte
-- ---------------------------------------------------------------------------
do $$
declare v_conc uuid;
begin
  perform kt.root();
  perform kt.como(7);
  perform kt.afirma(kuadra.es_plataforma_admin(), '(l) usuario 7 es SuperAdmin');
  perform kt.afirma(kt.n('select count(*) from kuadra.organizaciones') = 2, '(l) SuperAdmin ve las organizaciones (gestion de cuentas)');
  perform kt.afirma(kt.n('select count(*) from kuadra.pagos') = 0 and kt.n('select count(*) from kuadra.sesiones_caja') = 0
                    and kt.n('select count(*) from kuadra.clientes') = 0 and kt.n('select count(*) from kuadra.creditos') = 0, '(l) SuperAdmin sin concesion no lee datos de cartera');
  perform kt.root();
  -- concesion vigente en A y vencida en B (con un ingreso reciente en B: solo falla por vencida)
  insert into kuadra.concesiones_soporte (org_id, admin_id, motivo, creada_en, hasta, ultimo_ingreso_en, ultimo_ingreso_por) values
    (kt.id('org', 1), kt.id('user', 7), 'Ticket 1', now() - interval '1 minute', now() + interval '1 hour', null, null),
    (kt.id('org', 2), kt.id('user', 7), 'Ticket vencido', now() - interval '2 hours', now() - interval '1 hour',
     now() - interval '1 minute', kt.id('user', 7));
  perform kt.como(7);
  perform kt.afirma(kt.n(format('select count(*) from kuadra.pagos where org_id = %L', kt.id('org', 1))) = 0, '(l) con concesion pero sin ingreso registrado no lee pagos de A');
  perform kuadra.soporte_entrar(kt.id('org', 1));
  perform kt.falla(format('select kuadra.soporte_entrar(%L)', kt.id('org', 2)), 'ya venció', '(l) no se entra con una concesion vencida');
  perform kt.afirma((kuadra.soporte_ver(kt.id('org', 1), 'resumen') -> 'por_verificar') is not null, '(l) con ingreso consulta pagos de A con soporte_ver');
  perform kt.afirma((select sum((r ->> 'clientes')::int) from jsonb_array_elements(kuadra.soporte_ver(kt.id('org', 1), 'resumen') -> 'rutas') r) > 0, '(l) con ingreso consulta clientes de A con soporte_ver');
  perform kt.afirma(kt.n('select count(*) from kuadra.pagos') = 0 and kt.n('select count(*) from kuadra.clientes') = 0, '(l) las tablas siguen cerradas aun con ingreso');
  perform kt.falla(format('select kuadra.soporte_ver(%L, ''resumen'')', kt.id('org', 2)), 'no está activo', '(l) concesion vencida no da acceso a B');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,''efectivo'',1000)',
                   kt.id('org', 1), kt.id('cred', 1), kt.id('cli', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1)),
                   'row-level security', '(l) la concesion es de solo lectura: no inserta pagos');
  perform kt.falla(format('insert into kuadra.clientes (org_id, ruta_id, nombre, creado_por) values (%L,%L,''x'',%L)', kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 7)),
                   'row-level security', '(l) la concesion es de solo lectura: no inserta clientes');
  perform kt.falla(format('select kuadra.anular_pago(%L, ''soporte'')', kt.id('pago', 1)), 'sin permiso', '(l) la concesion no permite anular pagos');
  perform kt.falla(format('select * from kuadra.cerrar_sesion_caja(%L, 0)', kt.id('ses', 1)), 'sin permiso', '(l) la concesion no permite cerrar cajas');
  perform kt.falla(format('update kuadra.pagos set monto = 1 where id = %L', kt.id('pago', 1)), 'permission denied', '(l) la concesion no permite UPDATE');
  perform kt.falla('select count(*) from kuadra.plataforma_admins', 'permission denied', '(l) nadie lee plataforma_admins por la API');
  -- el admin de la organizacion otorga y revoca concesiones (solo con autorizar_soporte)
  perform kt.como(1);
  perform kt.falla(format('insert into kuadra.concesiones_soporte (org_id, admin_id, motivo, hasta) values (%L,%L,''largo'', now() + interval ''40 days'')', kt.id('org', 1), kt.id('user', 7)),
                   'permission denied', '(l) no se insertan concesiones directamente');
  perform kt.falla(format('select kuadra.autorizar_soporte(%L, ''Ticket largo'', 960)', kt.id('org', 1)),
                   'duración', '(l) una concesion no puede durar mas de 7 dias');
  perform kt.falla(format('select kuadra.autorizar_soporte(%L, ''Ticket 2'', 24)', kt.id('org', 1)),
                   'vigente', '(l) no hay dos concesiones vigentes a la vez');
  -- el admin revoca la concesion vigente de A (Ticket 1) con la funcion
  perform kuadra.revocar_soporte(c.id) from kuadra.concesiones_soporte c where c.org_id = kt.id('org', 1) and c.motivo = 'Ticket 1';
  perform kt.ok('(l) el admin revoca la concesion vigente de Ticket 1');
  v_conc := (kuadra.autorizar_soporte(kt.id('org', 1), 'Ticket 2', 24) ->> 'id')::uuid;
  perform kt.ok('(l) el admin de la organizacion otorga una concesion');
  perform kt.como(2);
  perform kt.falla(format('select kuadra.revocar_soporte(%L)', v_conc), 'sin permiso', '(l) otro admin no revoca la concesion');
  perform kt.como(1);
  perform kuadra.revocar_soporte(v_conc); perform kt.ok('(l) el admin revoca su concesion');
  perform kt.root();
  perform kt.falla(format('update kuadra.concesiones_soporte set hasta = now() + interval ''10 days'' where id = %L', v_conc), 'acortar', '(l) una concesion no se puede extender');
end $$;
-- en otra transaccion la revocacion ya rige
do $$ begin
  perform kt.como(7);
  perform kt.afirma(kt.n(format('select count(*) from kuadra.pagos where org_id = %L', kt.id('org', 1))) = 0, '(l) revocada la concesion, el SuperAdmin pierde el acceso');
  perform kt.falla(format('select kuadra.soporte_ver(%L, ''resumen'')', kt.id('org', 1)), 'no está activo', '(l) revocada la concesion, soporte_ver falla');
end $$;

-- ---------------------------------------------------------------------------
-- (m) cadena de auditoria
-- ---------------------------------------------------------------------------
do $$
declare v_ok boolean; v_a boolean; v_b boolean; v_msg text;
begin
  perform kt.root();
  perform kt.afirma(kt.n(format('select count(*) from kuadra.auditoria where org_id = %L', kt.id('org', 1))) > 20, '(m) hay filas de auditoria en A');
  perform kt.afirma(kuadra.verificar_cadena_auditoria(kt.id('org', 1)) and kuadra.verificar_cadena_auditoria(kt.id('org', 2)), '(m) la cadena verifica true en A y B');
  perform kt.afirma(kt.n(format('select max(secuencia) - count(*) from kuadra.auditoria where org_id = %L', kt.id('org', 1))) = 0, '(m) secuencia contigua por organizacion');
  perform kt.afirma(kt.n('select count(*) from kuadra.auditoria where hash_anterior is null') = 2, '(m) cada organizacion tiene un unico genesis');
  perform kt.como(1);
  perform kt.afirma(kuadra.verificar_cadena_auditoria(kt.id('org', 1)), '(m) el admin verifica su cadena');
  perform kt.root();
  -- alteracion de una fila (con el trigger desactivado explicitamente)
  begin
    alter table kuadra.auditoria disable trigger zz_no_modificar;
    update kuadra.auditoria set datos = '{"alterado": true}'::jsonb where org_id = kt.id('org', 1) and secuencia = 3;
    v_a := kuadra.verificar_cadena_auditoria(kt.id('org', 1));
    v_b := kuadra.verificar_cadena_auditoria(kt.id('org', 2));
    raise exception 'rollback_prueba';
  exception when others then
    v_msg := sqlerrm;
  end;
  perform kt.afirma(v_msg = 'rollback_prueba' and v_a = false and v_b = true, '(m) alterar una fila rompe la cadena de A (y no la de B)');
  begin
    alter table kuadra.auditoria disable trigger zz_no_modificar;
    delete from kuadra.auditoria where org_id = kt.id('org', 1) and secuencia = 5;
    v_a := kuadra.verificar_cadena_auditoria(kt.id('org', 1));
    raise exception 'rollback_prueba';
  exception when others then
    v_msg := sqlerrm;
  end;
  perform kt.afirma(v_msg = 'rollback_prueba' and v_a = false, '(m) borrar una fila intermedia rompe la cadena');
  begin
    alter table kuadra.auditoria disable trigger zz_no_modificar;
    update kuadra.auditoria set hash = '\x00'::bytea where org_id = kt.id('org', 2) and secuencia = 1;
    v_b := kuadra.verificar_cadena_auditoria(kt.id('org', 2));
    raise exception 'rollback_prueba';
  exception when others then
    v_msg := sqlerrm;
  end;
  perform kt.afirma(v_msg = 'rollback_prueba' and v_b = false, '(m) alterar un hash rompe la cadena');
  perform kt.afirma(kuadra.verificar_cadena_auditoria(kt.id('org', 1)) and kuadra.verificar_cadena_auditoria(kt.id('org', 2)), '(m) tras revertir, la cadena vuelve a verificar true');
  perform kt.afirma((select tgenabled from pg_trigger where tgname = 'zz_no_modificar' and tgrelid = 'kuadra.auditoria'::regclass) = 'A', '(m) el trigger de inmutabilidad sigue activo (ENABLE ALWAYS)');
end $$;

-- ---------------------------------------------------------------------------
-- (n) anon no lee nada
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  perform kt.anon();
  foreach t in array array['organizaciones', 'perfiles', 'membresias', 'plataforma_admins', 'concesiones_soporte', 'rutas',
                           'ruta_supervisores', 'clientes', 'referencias_cliente', 'novedades_cliente', 'plantillas_credito',
                           'creditos', 'cuotas', 'sesiones_caja', 'pagos', 'asignaciones_pago', 'gastos', 'movimientos_caja',
                           'auditoria', 'saldos_cuota'] loop
    perform kt.falla('select count(*) from kuadra.' || t, 'permission denied', '(n) anon no lee kuadra.' || t);
  end loop;
  perform kt.falla(format('insert into kuadra.clientes (org_id, ruta_id, nombre) values (%L,%L,''x'')', kt.id('org', 1), kt.id('ruta', 1)), 'permission denied', '(n) anon no inserta');
  perform kt.falla(format('select kuadra.rol_en(%L)', kt.id('org', 1)), 'permission denied', '(n) anon no ejecuta funciones');
  perform kt.falla(format('select kuadra.anular_pago(%L, ''x'')', kt.id('pago', 1)), 'permission denied', '(n) anon no anula pagos');
end $$;

-- ---------------------------------------------------------------------------
-- (o) extras: perfiles, topes de gasto, PIN, condiciones de credito
-- ---------------------------------------------------------------------------
do $$ begin
  perform kt.root();
  insert into auth.users (id) values (kt.id('user', 8));
  perform kt.falla(format('insert into kuadra.perfiles (id, usuario, nombre) values (%L, ''MAYUSCULA'', ''x'')', kt.id('user', 8)), 'perfiles_usuario_formato', '(o) el usuario debe ir en minusculas');
  perform kt.falla(format('insert into kuadra.perfiles (id, usuario, nombre) values (%L, ''multi'', ''x'')', kt.id('user', 8)), 'perfiles_usuario_uq', '(o) el usuario es unico globalmente');
  perform kt.como(3);
  perform kt.falla('select pin_intentos_fallidos from kuadra.perfiles', 'permission denied', '(o) el cobrador no lee columnas del PIN');
  perform kt.afirma(kt.n('select count(*) from kuadra.perfiles') = 1, '(o) el cobrador solo ve su perfil');
  perform kt.como(1);
  perform kt.afirma(kt.n('select count(*) from kuadra.perfiles') = 5, '(o) el admin ve los perfiles de sus 5 miembros en A');
  -- tope de gasto diario por membresia
  perform kt.root();
  update kuadra.membresias set tope_gasto_diario = 5000 where org_id = kt.id('org', 1) and perfil_id = kt.id('user', 3);
  perform kt.como(3);
  perform kt.falla(format('insert into kuadra.gastos (org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto) values (%L,%L,%L,%L,''gasolina'',6000)',
                   kt.id('org', 1), kt.id('ses', 1), kt.id('ruta', 1), kt.id('user', 3)), 'gastos_foto_chk', '(o) un gasto sobre el tope exige foto del recibo');
  execute format('insert into kuadra.gastos (id, org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto, foto_recibo_path) values (%L,%L,%L,%L,%L,''gasolina'',6000,''recibos/x.webp'')',
                 kt.id('gasto', 10), kt.id('org', 1), kt.id('ses', 1), kt.id('ruta', 1), kt.id('user', 3));
  perform kt.afirma((select requiere_aprobacion from kuadra.gastos where id = kt.id('gasto', 10)), '(o) el servidor marca requiere_aprobacion al superar el tope');
  perform kt.falla(format('insert into kuadra.gastos (org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto, aprobado_por, aprobado_en) values (%L,%L,%L,%L,''x'',100,%L,now())',
                   kt.id('org', 1), kt.id('ses', 1), kt.id('ruta', 1), kt.id('user', 3), kt.id('user', 3)), 'row-level security', '(o) el cobrador no se auto-aprueba gastos');
  perform kt.como(1);
  perform kuadra.resolver_gasto(kt.id('gasto', 10), true); perform kt.ok('(o) el admin aprueba el gasto');
  -- plantillas de credito configurables
  perform kt.falla(format('insert into kuadra.plantillas_credito (org_id, nombre, modalidad, frecuencia, num_cuotas) values (%L,''K'',''cuota_fija'',''cada_k_dias'',10)', kt.id('org', 1)),
                   'plantillas_k_dias_chk', '(o) cada_k_dias exige el numero de dias');
  execute format('insert into kuadra.plantillas_credito (org_id, nombre, modalidad, frecuencia, cada_k_dias, num_cuotas, tasa_bp, dias_gracia, mora_activa, mora_tasa_bp, excluir_domingos)
                  values (%L,''Diario 20'',''tasa_fija_capital'',''diaria'',null,20,2000,1,true,50,true)', kt.id('org', 1));
  perform kt.ok('(o) el admin crea una plantilla de credito (tasa en puntos basicos)');
  perform kt.como(3);
  perform kt.afirma(kt.n('select count(*) from kuadra.plantillas_credito') = 1, '(o) el cobrador lee las plantillas de su organizacion');
  perform kt.falla(format('insert into kuadra.plantillas_credito (org_id, nombre, modalidad, frecuencia, num_cuotas) values (%L,''X'',''cuota_fija'',''diaria'',5)', kt.id('org', 1)),
                   'row-level security', '(o) el cobrador no crea plantillas');
  perform kt.como(2);
  perform kt.afirma(kt.n('select count(*) from kuadra.plantillas_credito') = 0, '(o) otra organizacion no ve las plantillas');
  -- novedades
  perform kt.como(3);
  execute format('insert into kuadra.novedades_cliente (org_id, cliente_id, ruta_id, tipo, fecha_promesa) values (%L,%L,%L,''promesa_pago'', current_date + 3)', kt.id('org', 1), kt.id('cli', 1), kt.id('ruta', 1));
  perform kt.ok('(o) el cobrador registra una novedad en su ruta');
  perform kt.falla(format('insert into kuadra.novedades_cliente (org_id, cliente_id, ruta_id, tipo) values (%L,%L,%L,''promesa_pago'')', kt.id('org', 1), kt.id('cli', 1), kt.id('ruta', 1)),
                   'novedades_promesa_chk', '(o) la promesa de pago exige fecha');
  perform kt.falla(format('insert into kuadra.novedades_cliente (org_id, cliente_id, ruta_id, tipo) values (%L,%L,%L,''viajo'')', kt.id('org', 1), kt.id('cli', 2), kt.id('ruta', 1)),
                   'row-level security', '(o) la novedad debe corresponder a un cliente de la ruta');
end $$;

-- ---------------------------------------------------------------------------
-- Resumen
-- ---------------------------------------------------------------------------
do $$
declare v_faltan text;
begin
  select string_agg(l, ',') into v_faltan
    from unnest(array['a','b','c','d','e','f','g','h','i','j','k','l','m','n','o']) l
   where not exists (select 1 from kt.log where nombre like '(' || l || ')%');
  if v_faltan is not null then
    raise exception 'FAIL - casos sin ningun ok: %', v_faltan;
  end if;
  raise notice 'RESUMEN: % comprobaciones ok en 15 casos', (select count(*) from kt.log);
end $$;
