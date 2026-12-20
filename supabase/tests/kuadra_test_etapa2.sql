-- Pruebas de la etapa 2B de Kuadra: creditos, asignacion FIFO, saldos, renovacion y mora.
-- Mismo mini framework que kuadra_test.sql; corre en su propia base de datos (ver correr.sh).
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
                      when 'cred' then '55' when 'cuota' then '66' when 'ses' then '77' when 'pago' then '88'
                      else 'ee' end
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
create function kt.root() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'none', true);
end $$;

-- "Hoy" en la zona horaria de la organizacion (como lo calcula la vista saldos_credito).
create function kt.hoy() returns date language sql stable as $$
  select (now() at time zone 'America/Bogota')::date
$$;

-- JSON de un credito: valores = valor de cada cuota; vencimiento i = inicio + i * paso.
create function kt.cj(p_cred int, p_cli int, p_ruta int, p_valores bigint[], p_interes bigint default 0,
                      p_inicio date default null, p_paso int default 7, p_cond jsonb default null,
                      p_des jsonb default null, p_refin int default null, p_org int default 1)
returns jsonb language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', kt.id('cred', p_cred), 'org_id', kt.id('org', p_org), 'cliente_id', kt.id('cli', p_cli),
    'ruta_id', kt.id('ruta', p_ruta),
    'condiciones', coalesce(p_cond, '{"modalidad":"cuota_fija","frecuencia":"semanal","tasa_bp":0,"dias_gracia":0,"mora_activa":false}'::jsonb),
    'capital', (select sum(v) from unnest(p_valores) v) - p_interes,
    'interes_total', p_interes,
    'fecha_inicio', coalesce(p_inicio, kt.hoy()),
    'cuotas', (select jsonb_agg(jsonb_build_object('numero', i, 'vencimiento', coalesce(p_inicio, kt.hoy()) + i * p_paso,
                                                   'valor', p_valores[i]) order by i)
                 from generate_subscripts(p_valores, 1) i),
    'desembolso', coalesce(p_des, '{"metodo":"ninguno"}'::jsonb),
    'refinanciado_desde_id', case when p_refin is not null then to_jsonb(kt.id('cred', p_refin)) end))
$$;

create function kt.crear(p jsonb) returns uuid language sql as $$ select kuadra.crear_credito(p) $$;
create function kt.intentar(p jsonb, p_patron text, p_nombre text) returns void language sql as $$
  select kt.falla(format('select kuadra.crear_credito(%L::jsonb)', p), p_patron, p_nombre)
$$;

-- Pago de prueba insertado por el propietario/servicio (el trigger lo asigna solo).
create function kt.pago(p_n int, p_credito int, p_sesion int, p_metodo text, p_cuenta text, p_monto bigint,
                        p_ref text default null, p_edad interval default '0') returns uuid language plpgsql as $$
declare
  v_ses kuadra.sesiones_caja;
  v_cr  kuadra.creditos;
  v_id  uuid := kt.id('pago', p_n);
begin
  select * into v_ses from kuadra.sesiones_caja where id = kt.id('ses', p_sesion);
  select * into v_cr from kuadra.creditos where id = kt.id('cred', p_credito);
  insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo,
                            cuenta_destino, monto, banco, referencia, synced_at)
  values (v_id, v_ses.org_id, v_cr.id, v_cr.cliente_id, v_ses.ruta_id, v_ses.cobrador_id, v_ses.id,
          p_metodo::kuadra.metodo_pago, p_cuenta::kuadra.cuenta_destino,
          p_monto, case when p_metodo = 'digital' then 'Bancolombia' end, p_ref, now() - p_edad);
  return v_id;
end $$;

-- Saldo vigente de la cuota numero p_numero del credito p_cred (via la vista saldos_cuota).
create function kt.saldo(p_cred int, p_numero int) returns bigint language sql stable as $$
  select saldo from kuadra.saldos_cuota where credito_id = kt.id('cred', p_cred) and numero = p_numero
$$;
create function kt.estado(p_cred int) returns text language sql stable as $$
  select estado::text from kuadra.creditos where id = kt.id('cred', p_cred)
$$;

-- ---------------------------------------------------------------------------
-- Datos base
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
    (kt.id('user', 3), 'cobra.a1', 'Cobrador A1'), (kt.id('user', 4), 'cobra.a2', 'Cobrador A2'),
    (kt.id('user', 5), 'super.a', 'Supervisor A'), (kt.id('user', 6), 'bodega.a', 'Bodeguero A'),
    (kt.id('user', 7), 'super.b', 'Supervisor sin ruta');
  insert into kuadra.membresias (org_id, perfil_id, rol) values
    (kt.id('org', 1), kt.id('user', 1), 'admin'), (kt.id('org', 2), kt.id('user', 2), 'admin'),
    (kt.id('org', 1), kt.id('user', 3), 'cobrador'), (kt.id('org', 1), kt.id('user', 4), 'cobrador'),
    (kt.id('org', 1), kt.id('user', 5), 'supervisor'), (kt.id('org', 1), kt.id('user', 6), 'bodeguero'),
    (kt.id('org', 1), kt.id('user', 7), 'supervisor');
  insert into kuadra.rutas (id, org_id, nombre, cobrador_id) values
    (kt.id('ruta', 1), kt.id('org', 1), 'Ruta A1', kt.id('user', 3)),
    (kt.id('ruta', 2), kt.id('org', 1), 'Ruta A2', kt.id('user', 4)),
    (kt.id('ruta', 3), kt.id('org', 2), 'Ruta B1', null);
  insert into kuadra.ruta_supervisores (org_id, ruta_id, perfil_id) values (kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 5));
  insert into kuadra.clientes (id, org_id, ruta_id, nombre, cupo, bloqueado, motivo_bloqueo) values
    (kt.id('cli', 1), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 1', 0, false, null),
    (kt.id('cli', 2), kt.id('org', 1), kt.id('ruta', 2), 'Cliente 2 (ruta A2)', 0, false, null),
    (kt.id('cli', 3), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 3 bloqueado', 0, true, 'Mora historica'),
    (kt.id('cli', 4), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 4 con cupo', 40000, false, null),
    (kt.id('cli', 5), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 5', 0, false, null),
    (kt.id('cli', 6), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 6', 0, false, null),
    (kt.id('cli', 7), kt.id('org', 2), kt.id('ruta', 3), 'Cliente B', 0, false, null);
  insert into kuadra.sesiones_caja (id, org_id, ruta_id, cobrador_id, fecha, base_inicial) values
    (kt.id('ses', 1), kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 3), kt.hoy(), 0),
    (kt.id('ses', 2), kt.id('org', 1), kt.id('ruta', 2), kt.id('user', 4), kt.hoy(), 0),
    (kt.id('ses', 4), kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 3), kt.hoy() - 1, 100000),
    (kt.id('ses', 5), kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 3), kt.hoy() - 2, 0);
  update kuadra.sesiones_caja set estado = 'cerrada', efectivo_contado = 0, efectivo_esperado = 0, diferencia = 0,
         cerrada_por = kt.id('user', 1), cerrada_en = now() where id = kt.id('ses', 5);
end $$;

-- ---------------------------------------------------------------------------
-- (A) crear_credito: validaciones del plan
-- ---------------------------------------------------------------------------
do $$
declare v_id uuid;
begin
  perform kt.como(1);
  v_id := kt.crear(kt.cj(1, 1, 1, array[10000, 10000, 10000]::bigint[], 3000));
  perform kt.afirma(v_id = kt.id('cred', 1), '(A) admin crea un credito valido y recibe su id');
  perform kt.afirma((select capital = 27000 and interes_total = 3000 and total = 30000 and num_cuotas = 3 and estado = 'activo'
                       and creado_por = kt.id('user', 1) from kuadra.creditos where id = v_id), '(A) el credito guarda capital, interes, total y estado activo');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.cuotas where credito_id = %L', v_id)) = 3
                    and kt.n(format('select sum(valor) from kuadra.cuotas where credito_id = %L', v_id)) = 30000, '(A) se guardan las 3 cuotas con su valor');
  perform kt.afirma((select condiciones ->> 'modalidad' = 'cuota_fija' from kuadra.creditos where id = v_id), '(A) las condiciones quedan como snapshot jsonb');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.auditoria where tabla = ''creditos'' and fila_id = %L', v_id)) >= 1, '(A) la creacion queda auditada');

  perform kt.intentar(jsonb_set(kt.cj(90, 1, 1, array[10000, 10000]::bigint[]), '{capital}', '20001'), 'suma', '(A) plan con suma incorrecta falla');
  perform kt.intentar(jsonb_set(kt.cj(91, 1, 1, array[10000, 10000]::bigint[]), '{interes_total}', '5'), 'suma', '(A) interes que no cuadra con las cuotas falla');
  perform kt.intentar(jsonb_set(jsonb_set(kt.cj(92, 1, 1, array[10000, 10000, 10000]::bigint[]), '{cuotas,1,vencimiento}', to_jsonb((kt.hoy() + 7)::text)), '{cuotas,0,vencimiento}', to_jsonb((kt.hoy() + 14)::text)),
                      'vencimientos', '(A) vencimientos no crecientes fallan');
  perform kt.intentar(jsonb_set(kt.cj(93, 1, 1, array[10000, 10000]::bigint[]), '{cuotas,1,vencimiento}', to_jsonb((kt.hoy() + 7)::text)),
                      'vencimientos', '(A) vencimientos repetidos fallan (estrictamente crecientes)');
  perform kt.intentar(kt.cj(94, 1, 1, array[10000, 10000]::bigint[], 0, kt.hoy(), 0), 'vencimientos', '(A) vencimiento igual a fecha_inicio falla');
  perform kt.intentar(jsonb_set(kt.cj(95, 1, 1, array[10000, 10000]::bigint[]), '{cuotas,1,numero}', '5'), 'consecutivos', '(A) numeros de cuota no consecutivos fallan');
  perform kt.intentar(jsonb_set(kt.cj(96, 1, 1, array[10000, 10000]::bigint[]), '{cuotas,1,numero}', '1'), 'consecutivos', '(A) numeros de cuota repetidos fallan');
  perform kt.intentar(jsonb_set(jsonb_set(kt.cj(97, 1, 1, array[10000, 10000]::bigint[]), '{cuotas,1,valor}', '0'), '{cuotas,0,valor}', '20000'), 'valor', '(A) una cuota con valor 0 falla');
  perform kt.intentar(jsonb_set(kt.cj(98, 1, 1, array[10000]::bigint[]), '{cuotas}', '[]'), 'lista no vacia', '(A) sin cuotas falla');
  perform kt.intentar(jsonb_set(kt.cj(99, 1, 1, array[10000, 10000]::bigint[]), '{capital}', '"abc"'), 'bigint', '(A) capital no numerico falla');
  perform kt.intentar(jsonb_set(kt.cj(99, 1, 1, array[10000, 10000]::bigint[]), '{capital}', '20000.5'), 'bigint', '(A) capital con decimales falla (dinero entero)');
  perform kt.intentar(jsonb_set(kt.cj(99, 1, 1, array[10000, 10000]::bigint[]), '{condiciones}', '{"modalidad":"inventada","frecuencia":"semanal"}'), 'modalidad', '(A) modalidad invalida falla');
  perform kt.intentar(kt.cj(99, 2, 1, array[10000]::bigint[]), 'cliente no existe en esa ruta', '(A) cliente de otra ruta falla');
  perform kt.intentar(kt.cj(99, 7, 1, array[10000]::bigint[]), 'cliente no existe en esa ruta', '(A) cliente de otra organizacion falla');
  perform kt.afirma(kt.n('select count(*) from kuadra.creditos') = 1, '(A) ningun intento fallido deja filas');
end $$;

-- ---------------------------------------------------------------------------
-- (B) permisos: rol, configuracion, tope, cupo y bloqueo
-- ---------------------------------------------------------------------------
do $$
begin
  perform kt.como(3);
  perform kt.intentar(kt.cj(10, 1, 1, array[10000]::bigint[]), 'no permite que el cobrador', '(B) cobrador sin la configuracion no crea creditos');
  perform kt.root();
  update kuadra.organizaciones set config = '{"cobrador_crea_creditos": true}' where id = kt.id('org', 1);
  update kuadra.membresias set tope_credito = 50000 where org_id = kt.id('org', 1) and perfil_id = kt.id('user', 3);
  perform kt.como(3);
  perform kt.crear(kt.cj(10, 1, 1, array[50000]::bigint[]));
  perform kt.ok('(B) cobrador con la configuracion activa crea un credito (capital igual al tope)');
  perform kt.intentar(kt.cj(11, 1, 1, array[60000]::bigint[]), 'tope de credito', '(B) cobrador con capital sobre su tope falla');
  perform kt.intentar(kt.cj(11, 3, 1, array[10000]::bigint[]), 'bloqueado', '(B) cobrador no otorga credito a un cliente bloqueado');
  perform kt.intentar(kt.cj(11, 4, 1, array[41000]::bigint[]), 'cupo', '(B) cobrador no supera el cupo del cliente');
  perform kt.crear(kt.cj(12, 4, 1, array[40000]::bigint[]));
  perform kt.ok('(B) cobrador dentro del cupo del cliente crea el credito');
  perform kt.intentar(kt.cj(11, 2, 2, array[10000]::bigint[]), 'Sin permiso', '(B) cobrador no crea en la ruta de otro');
  perform kt.como(4);
  perform kt.intentar(kt.cj(11, 1, 1, array[10000]::bigint[]), 'Sin permiso', '(B) otro cobrador no crea en una ruta ajena');
  perform kt.como(5);
  perform kt.intentar(kt.cj(11, 3, 1, array[10000]::bigint[]), 'bloqueado', '(B) supervisor no otorga credito a cliente bloqueado');
  perform kt.crear(kt.cj(13, 4, 1, array[90000]::bigint[]));
  perform kt.ok('(B) supervisor de la ruta supera el cupo y el tope del cobrador');
  perform kt.intentar(kt.cj(11, 2, 2, array[10000]::bigint[]), 'Sin permiso', '(B) supervisor no crea en una ruta que no supervisa');
  perform kt.como(7);
  perform kt.intentar(kt.cj(11, 1, 1, array[10000]::bigint[]), 'Sin permiso', '(B) supervisor sin rutas asignadas no crea');
  perform kt.como(6);
  perform kt.intentar(kt.cj(11, 1, 1, array[10000]::bigint[]), 'Sin permiso', '(B) bodeguero no crea creditos');
  perform kt.como(2);
  perform kt.intentar(kt.cj(11, 1, 1, array[10000]::bigint[]), 'Sin permiso', '(B) admin de otra organizacion no crea');
  perform kt.como(1);
  perform kt.crear(kt.cj(14, 3, 1, array[10000]::bigint[]));
  perform kt.ok('(B) el admin si otorga credito a un cliente bloqueado');
  perform kt.anon();
  perform kt.falla(format('select kuadra.crear_credito(%L::jsonb)', kt.cj(15, 1, 1, array[10000]::bigint[])), 'permission denied', '(B) anon no ejecuta crear_credito');
  perform kt.como(1);
  perform kt.falla(format('select kuadra.asignar_pago(%L)', kt.id('pago', 1)), 'permission denied', '(B) asignar_pago es interna: authenticated no la ejecuta');
  perform kt.falla(format('select kuadra.crear_credito_interno(%L::jsonb, false)', kt.cj(15, 1, 1, array[10000]::bigint[])), 'permission denied', '(B) crear_credito_interno no es publica');
  perform kt.root();
  perform kt.afirma(kt.n('select count(*) from kuadra.creditos') = 5, '(B) solo existen los 5 creditos validos');
end $$;

-- ---------------------------------------------------------------------------
-- (C) idempotencia
-- ---------------------------------------------------------------------------
do $$
declare v_j jsonb := kt.cj(20, 5, 1, array[5000, 5000]::bigint[], 1000);
begin
  perform kt.como(1);
  perform kt.crear(v_j);
  perform kt.afirma(kt.crear(v_j) = kt.id('cred', 20), '(C) el mismo id con los mismos datos devuelve el existente');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.creditos where id = %L', kt.id('cred', 20))) = 1
                    and kt.n(format('select count(*) from kuadra.cuotas where credito_id = %L', kt.id('cred', 20))) = 2, '(C) el reintento no duplica creditos ni cuotas');
  perform kt.intentar(jsonb_set(jsonb_set(v_j, '{capital}', '8000'), '{interes_total}', '2000'), 'datos distintos', '(C) mismo id con otro capital falla');
  perform kt.intentar(jsonb_set(jsonb_set(v_j, '{cuotas,0,valor}', '4000'), '{cuotas,1,valor}', '6000'), 'datos distintos', '(C) mismo id con otro plan de cuotas falla');
  perform kt.intentar(jsonb_set(v_j, '{cliente_id}', to_jsonb(kt.id('cli', 6)::text)), 'datos distintos', '(C) mismo id con otro cliente falla');
  -- el reintento de un cobrador sigue siendo idempotente aunque el cliente se bloquee despues
  perform kt.root();
  update kuadra.clientes set bloqueado = true, motivo_bloqueo = 'Bloqueo posterior' where id = kt.id('cli', 4);
  perform kt.como(3);
  perform kt.afirma(kt.crear(kt.cj(12, 4, 1, array[40000]::bigint[])) = kt.id('cred', 12), '(C) el reintento ya creado no se rechaza por un bloqueo posterior');
  perform kt.como(2);
  perform kt.intentar(v_j, 'Sin permiso', '(C) otra organizacion no ve ni reutiliza el id');
end $$;

-- ---------------------------------------------------------------------------
-- (D) asignacion FIFO en el servidor
-- ---------------------------------------------------------------------------
do $$
begin
  perform kt.como(1);
  perform kt.crear(kt.cj(30, 5, 1, array[10000, 10000, 10000, 10000]::bigint[]));
  perform kt.root();
  -- pago parcial
  perform kt.pago(1, 30, 1, 'efectivo', null, 4000);
  perform kt.afirma(kt.saldo(30, 1) = 6000 and (select estado from kuadra.saldos_cuota where credito_id = kt.id('cred', 30) and numero = 1) = 'parcial', '(D) un pago parcial deja la cuota 1 en estado parcial');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.asignaciones_pago where pago_id = %L', kt.id('pago', 1))) = 1, '(D) el trigger crea la asignacion al insertar el pago');
  -- pago que cubre 2,5 cuotas (completa la 1 y llega a 2,5)
  perform kt.pago(2, 30, 1, 'efectivo', null, 21000);
  perform kt.afirma(kt.saldo(30, 1) = 0 and kt.saldo(30, 2) = 0 and kt.saldo(30, 3) = 5000 and kt.saldo(30, 4) = 10000, '(D) 4000 + 21000 cubren 2,5 cuotas en orden FIFO');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.asignaciones_pago where pago_id = %L', kt.id('pago', 2))) = 3, '(D) el pago de 21000 se reparte en 3 asignaciones (6000, 10000, 5000)');
  perform kt.afirma(kt.n(format('select sum(monto) from kuadra.asignaciones_pago where pago_id = %L', kt.id('pago', 2))) = 21000, '(D) lo asignado suma el monto del pago');
  perform kt.afirma(kt.estado(30) = 'activo' and kt.n('select count(*) from kuadra.pagos_saldo_a_favor where credito_id = ' || quote_literal(kt.id('cred', 30))) = 0, '(D) credito con saldo sigue activo y sin saldo a favor');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.asignaciones_pago a join kuadra.cuotas c on c.id = a.cuota_id where a.pago_id = %L and c.numero > 3', kt.id('pago', 2))) = 0, '(D) no se asigna a cuotas posteriores mientras haya saldo anterior');
  -- sobrepago: sin error, queda saldo a favor
  perform kt.como(1);
  perform kt.crear(kt.cj(31, 5, 1, array[5000, 5000]::bigint[]));
  perform kt.root();
  perform kt.pago(3, 31, 1, 'efectivo', null, 12000);
  perform kt.afirma(kt.n(format('select count(*) from kuadra.pagos where id = %L', kt.id('pago', 3))) = 1, '(D) un sobrepago NO se rechaza: el dinero se recibio');
  perform kt.afirma(kt.n(format('select sum(monto) from kuadra.asignaciones_pago where pago_id = %L', kt.id('pago', 3))) = 10000, '(D) del sobrepago se asignan solo 10000 (el saldo del credito)');
  perform kt.afirma((select monto = 12000 and asignado = 10000 and sobrante = 2000 from kuadra.pagos_saldo_a_favor where pago_id = kt.id('pago', 3)), '(D) la vista pagos_saldo_a_favor muestra monto, asignado y sobrante');
  perform kt.afirma((select (datos ->> 'sobrante')::bigint = 2000 from kuadra.auditoria where accion = 'saldo_a_favor' and fila_id = kt.id('pago', 3)), '(D) el sobrante queda en auditoria (saldo_a_favor)');
  perform kt.pago(4, 31, 1, 'efectivo', null, 3000);
  perform kt.afirma((select sobrante = 3000 and asignado = 0 from kuadra.pagos_saldo_a_favor where pago_id = kt.id('pago', 4)), '(D) un pago sobre un credito ya pagado queda totalmente como saldo a favor');
  perform kt.afirma(kt.n('select count(*) from kuadra.asignaciones_pago where monto <= 0') = 0, '(D) nunca se crean asignaciones de monto cero');
end $$;

-- ---------------------------------------------------------------------------
-- (E) estado del credito y reversion (anulacion y rechazo)
-- ---------------------------------------------------------------------------
do $$
begin
  perform kt.afirma(kt.estado(31) = 'pagado', '(E) el credito sin saldo pasa a pagado (paz y salvo)');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.auditoria where accion = ''paz_y_salvo'' and fila_id = %L', kt.id('cred', 31))) = 1, '(E) el paz y salvo queda auditado');
  perform kt.como(1);
  perform kt.crear(kt.cj(32, 5, 1, array[5000, 5000]::bigint[]));
  perform kt.root();
  perform kt.pago(10, 32, 1, 'efectivo', null, 10000);
  perform kt.afirma(kt.estado(32) = 'pagado', '(E) pago total: credito pagado');
  perform kt.como(1);
  perform kuadra.anular_pago(kt.id('pago', 10), 'Error de captura');
  perform kt.afirma(kt.estado(32) = 'activo' and kt.saldo(32, 1) = 5000 and kt.saldo(32, 2) = 5000, '(E) al anular el pago el credito vuelve a activo y los saldos se restauran');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.asignaciones_pago where pago_id = %L and revertida_en is null', kt.id('pago', 10))) = 0, '(E) las asignaciones del pago anulado quedan revertidas');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.auditoria where accion = ''reactivar_credito'' and fila_id = %L', kt.id('cred', 32))) = 1, '(E) la reactivacion queda auditada');

  -- anulacion de un pago anterior reaplica el sobrante de un pago posterior
  perform kt.crear(kt.cj(33, 5, 1, array[10000, 10000, 10000]::bigint[]));
  perform kt.root();
  perform kt.pago(20, 33, 1, 'efectivo', null, 10000, null, interval '3 minutes');   -- A: cuota 1
  perform kt.pago(21, 33, 1, 'efectivo', null, 10000, null, interval '2 minutes');   -- B: cuota 2
  perform kt.pago(22, 33, 1, 'efectivo', null, 15000, null, interval '1 minute');    -- C: cuota 3 + 5000 sobrante
  perform kt.afirma(kt.estado(33) = 'pagado' and (select sobrante from kuadra.pagos_saldo_a_favor where pago_id = kt.id('pago', 22)) = 5000, '(E) tres pagos: credito pagado y 5000 de saldo a favor en el ultimo');
  perform kt.como(1);
  perform kuadra.anular_pago(kt.id('pago', 20), 'Pago duplicado');
  perform kt.afirma(kt.saldo(33, 1) = 5000 and kt.saldo(33, 2) = 0 and kt.saldo(33, 3) = 0, '(E) anular A restaura la cuota 1 y reaplica 5000 del sobrante de C a ella');
  perform kt.afirma(kt.n('select count(*) from kuadra.pagos_saldo_a_favor where credito_id = ' || quote_literal(kt.id('cred', 33))) = 0, '(E) ya no queda saldo a favor tras reaplicar');
  perform kt.afirma(kt.estado(33) = 'activo', '(E) el credito queda activo con 5000 pendientes');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.auditoria where accion = ''reaplicar_sobrante'' and fila_id = %L', kt.id('pago', 22))) = 1, '(E) la reaplicacion queda auditada');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.asignaciones_pago where pago_id = %L and revertida_en is null', kt.id('pago', 20))) = 0, '(E) el pago anulado no conserva asignaciones vigentes');
  -- reaplicar manual: no hay nada mas que reaplicar
  perform kt.afirma(kuadra.reaplicar_sobrantes(kt.id('cred', 33)) = 0, '(E) reaplicar_sobrantes sin sobrantes devuelve 0 (idempotente)');

  -- rechazo de un pago digital: igual que la anulacion
  perform kt.crear(kt.cj(34, 5, 1, array[10000, 10000]::bigint[]));
  perform kt.root();
  perform kt.pago(30, 34, 1, 'digital', 'negocio', 10000, 'REF-E-1', interval '3 minutes');  -- por verificar: cuota 1
  perform kt.pago(31, 34, 1, 'efectivo', null, 10000, null, interval '2 minutes');            -- cuota 2
  perform kt.pago(32, 34, 1, 'efectivo', null, 5000, null, interval '1 minute');              -- todo sobrante
  perform kt.afirma(kt.estado(34) = 'pagado' and (select sobrante from kuadra.pagos_saldo_a_favor where pago_id = kt.id('pago', 32)) = 5000, '(E) un pago digital por verificar ya se asigna y deja pagado el credito');
  perform kt.como(5);
  perform kuadra.verificar_pago(kt.id('pago', 30), false, 'Comprobante adulterado');
  perform kt.afirma(kt.saldo(34, 1) = 5000 and kt.saldo(34, 2) = 0, '(E) rechazar el pago digital restaura la cuota 1 y reaplica el sobrante');
  perform kt.afirma(kt.estado(34) = 'activo', '(E) tras el rechazo el credito vuelve a activo');
  perform kt.afirma(kt.n('select count(*) from kuadra.pagos_saldo_a_favor where credito_id = ' || quote_literal(kt.id('cred', 34))) = 0, '(E) el sobrante quedo reaplicado tras el rechazo');
  -- aprobar un pago digital no cambia las asignaciones
  perform kt.root();
  perform kt.pago(33, 34, 1, 'digital', 'negocio', 5000, 'REF-E-2');
  perform kt.como(1);
  perform kuadra.verificar_pago(kt.id('pago', 33), true);
  perform kt.afirma(kt.estado(34) = 'pagado' and kt.saldo(34, 1) = 0, '(E) aprobar un pago mantiene las asignaciones');
  -- reaplicar_sobrantes: permisos
  perform kt.como(3);
  perform kt.falla(format('select kuadra.reaplicar_sobrantes(%L)', kt.id('cred', 34)), 'sin permiso', '(E) el cobrador no ejecuta reaplicar_sobrantes');
  perform kt.como(5);
  perform kt.afirma(kuadra.reaplicar_sobrantes(kt.id('cred', 34)) = 0, '(E) el supervisor de la ruta si puede ejecutar reaplicar_sobrantes');
  perform kt.como(2);
  perform kt.falla(format('select kuadra.reaplicar_sobrantes(%L)', kt.id('cred', 34)), 'sin permiso', '(E) admin de otra organizacion no ejecuta reaplicar_sobrantes');
  perform kt.anon();
  perform kt.falla(format('select kuadra.reaplicar_sobrantes(%L)', kt.id('cred', 34)), 'permission denied', '(E) anon no ejecuta reaplicar_sobrantes');
end $$;

-- ---------------------------------------------------------------------------
-- (F) renovacion
-- ---------------------------------------------------------------------------
do $$
declare v_nuevo uuid;
begin
  perform kt.como(1);
  perform kt.crear(kt.cj(40, 6, 1, array[10000, 10000, 10000]::bigint[]));
  perform kt.root();
  perform kt.pago(40, 40, 4, 'efectivo', null, 10000);                 -- sesion 4: base 100000
  perform kt.afirma((select saldo from kuadra.saldos_credito where credito_id = kt.id('cred', 40)) = 20000, '(F) el credito a renovar tiene 20000 de saldo');
  perform kt.como(1);
  -- errores
  perform kt.falla(format('select kuadra.renovar_credito(%L::jsonb)', kt.cj(41, 6, 1, array[10000]::bigint[])), 'refinanciado_desde_id', '(F) renovar exige refinanciado_desde_id');
  perform kt.falla(format('select kuadra.renovar_credito(%L::jsonb)', kt.cj(41, 6, 1, array[10000]::bigint[], 0, null, 7, null, null, 40)), 'supera', '(F) el saldo anterior mayor al nuevo capital falla');
  perform kt.falla(format('select kuadra.renovar_credito(%L::jsonb)', kt.cj(41, 5, 1, array[40000]::bigint[], 0, null, 7, null, null, 40)), 'otro cliente', '(F) no se renueva el credito de otro cliente');
  perform kt.falla(format('select kuadra.renovar_credito(%L::jsonb)', kt.cj(41, 6, 1, array[40000]::bigint[], 0, null, 7, '{"modalidad":"cuota_fija","frecuencia":"semanal"}', '{"metodo":"efectivo"}', 40)), 'sesion_caja_id', '(F) desembolso en efectivo sin sesion falla');
  perform kt.falla(format('select kuadra.renovar_credito(%L::jsonb)', kt.cj(41, 6, 1, array[40000]::bigint[], 0, null, 7, null, jsonb_build_object('metodo', 'efectivo', 'sesion_caja_id', kt.id('ses', 5)), 40)), 'no admite registros', '(F) desembolso sobre una sesion cerrada falla');
  perform kt.falla(format('select kuadra.renovar_credito(%L::jsonb)', kt.cj(41, 6, 1, array[40000]::bigint[], 0, null, 7, null, jsonb_build_object('metodo', 'efectivo', 'sesion_caja_id', kt.id('ses', 2)), 40)), 'no existe en esa ruta', '(F) desembolso sobre una sesion de otra ruta falla');
  perform kt.afirma(kt.estado(40) = 'activo' and kt.n('select count(*) from kuadra.pagos where metodo = ''compensacion''') = 0, '(F) los intentos fallidos no tocan el credito anterior (transaccion atomica)');
  -- renovacion valida: capital 50000 + interes 10000 = 60000 en 2 cuotas; desembolso efectivo
  v_nuevo := kuadra.renovar_credito(kt.cj(41, 6, 1, array[30000, 30000]::bigint[], 10000, null, 7, null,
                                         jsonb_build_object('metodo', 'efectivo', 'sesion_caja_id', kt.id('ses', 4)), 40));
  perform kt.afirma(v_nuevo = kt.id('cred', 41), '(F) renovar_credito devuelve el id del credito nuevo');
  perform kt.root();
  perform kt.afirma(kt.estado(40) = 'refinanciado', '(F) el credito anterior queda refinanciado');
  perform kt.afirma((select saldo = 0 and cuotas_pendientes = 0 from kuadra.saldos_credito where credito_id = kt.id('cred', 40)), '(F) el anterior queda con saldo 0');
  perform kt.afirma((select monto = 20000 and metodo = 'compensacion' and origen = 'oficina' and estado_verificacion = 'no_aplica'
                            and sesion_caja_id is null and cuenta_destino is null and referencia is null
                       from kuadra.pagos where credito_id = kt.id('cred', 40) and metodo = 'compensacion'), '(F) el saldo se liquida con un pago de compensacion (oficina, sin sesion ni referencia)');
  perform kt.afirma((select refinanciado_desde_id = kt.id('cred', 40) and estado = 'activo' and capital = 50000 and total = 60000
                       from kuadra.creditos where id = kt.id('cred', 41)), '(F) el nuevo credito referencia al anterior');
  perform kt.afirma((select monto = 30000 and tipo = 'desembolso_credito' and credito_id = kt.id('cred', 41) and sesion_caja_id = kt.id('ses', 4)
                       from kuadra.movimientos_caja where credito_id = kt.id('cred', 41)), '(F) el desembolso en efectivo es capital - saldo descontado (30000)');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.movimientos_caja where credito_id = %L', kt.id('cred', 41))) = 1, '(F) un solo movimiento de desembolso');
  -- idempotencia de la renovacion
  perform kt.como(1);
  perform kt.afirma(kuadra.renovar_credito(kt.cj(41, 6, 1, array[30000, 30000]::bigint[], 10000, null, 7, null,
                                         jsonb_build_object('metodo', 'efectivo', 'sesion_caja_id', kt.id('ses', 4)), 40)) = kt.id('cred', 41), '(F) reintentar la renovacion devuelve el mismo credito');
  perform kt.root();
  perform kt.afirma(kt.n('select count(*) from kuadra.pagos where metodo = ''compensacion''') = 1
                    and kt.n(format('select count(*) from kuadra.movimientos_caja where credito_id = %L', kt.id('cred', 41))) = 1, '(F) el reintento no duplica compensacion ni desembolso');
  perform kt.como(1);
  perform kt.falla(format('select kuadra.renovar_credito(%L::jsonb)', kt.cj(42, 6, 1, array[40000]::bigint[], 0, null, 7, null, null, 40)), 'credito activo', '(F) un credito ya refinanciado no se renueva de nuevo');
  -- la compensacion no se anula ni se inserta por la API
  perform kt.falla(format('select kuadra.anular_pago(%L, ''x'')', (select id from kuadra.pagos where metodo = 'compensacion' limit 1)), 'compensacion', '(F) un pago de compensacion no se puede anular');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, metodo, monto, origen, estado_verificacion) values (%L,%L,%L,%L,''compensacion'',1000,''oficina'',''no_aplica'')',
                          kt.id('org', 1), kt.id('cred', 41), kt.id('cli', 6), kt.id('ruta', 1)), 'row-level security', '(F) la API no inserta pagos de compensacion');
  perform kt.root();
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto, origen, estado_verificacion) values (%L,%L,%L,%L,%L,%L,''compensacion'',1000,''oficina'',''no_aplica'')',
                          kt.id('org', 1), kt.id('cred', 41), kt.id('cli', 6), kt.id('ruta', 1), kt.id('user', 3), kt.id('ses', 1)), 'pagos_compensacion_chk', '(F) la compensacion no admite sesion de caja');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, metodo, cuenta_destino, monto, origen, estado_verificacion) values (%L,%L,%L,%L,''compensacion'',''negocio'',1000,''oficina'',''no_aplica'')',
                          kt.id('org', 1), kt.id('cred', 41), kt.id('cli', 6), kt.id('ruta', 1)), 'pagos_compensacion_chk', '(F) la compensacion no admite cuenta destino');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, metodo, monto, origen, estado_verificacion, referencia) values (%L,%L,%L,%L,''compensacion'',1000,''oficina'',''no_aplica'',''R1'')',
                          kt.id('org', 1), kt.id('cred', 41), kt.id('cli', 6), kt.id('ruta', 1)), 'pagos_compensacion_chk', '(F) la compensacion no admite referencia');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, metodo, monto, origen, estado_verificacion) values (%L,%L,%L,%L,''compensacion'',1000,''oficina'',''por_verificar'')',
                          kt.id('org', 1), kt.id('cred', 41), kt.id('cli', 6), kt.id('ruta', 1)), 'pagos_estado_metodo_chk', '(F) la compensacion es no_aplica');
  -- cierre de caja: cuenta el desembolso pero no la compensacion
  -- esperado = base 100000 + efectivo vigente 10000 - desembolso 30000 = 80000
  perform kt.como(1);
  perform kt.afirma((select o_esperado = 80000 and o_diferencia = 0 from kuadra.cerrar_sesion_caja(kt.id('ses', 4), 80000)), '(F) el cierre de caja descuenta el desembolso (30000) y no cuenta la compensacion (20000)');
  -- tras el cierre el anterior no cambia de estado ni siquiera si el nuevo se paga
  perform kt.root();
  perform kt.pago(41, 41, 1, 'efectivo', null, 60000);
  perform kt.afirma(kt.estado(41) = 'pagado' and kt.estado(40) = 'refinanciado', '(F) pagar el credito nuevo lo deja pagado y el anterior sigue refinanciado');
  -- cobrador: desembolso de credito propio y transferencia sin movimiento
  perform kt.como(3);
  perform kt.crear(kt.cj(43, 1, 1, array[20000]::bigint[], 0, null, 7, null, jsonb_build_object('metodo', 'efectivo', 'sesion_caja_id', kt.id('ses', 1))));
  perform kt.crear(kt.cj(44, 1, 1, array[20000]::bigint[], 0, null, 7, null, jsonb_build_object('metodo', 'transferencia')));
  perform kt.root();
  perform kt.afirma(kt.n(format('select sum(monto) from kuadra.movimientos_caja where credito_id = %L and tipo = ''desembolso_credito''', kt.id('cred', 43))) = 20000
                    and kt.n(format('select count(*) from kuadra.movimientos_caja where credito_id = %L', kt.id('cred', 44))) = 0, '(F) desembolso en efectivo registra movimiento; por transferencia no');
end $$;

-- ---------------------------------------------------------------------------
-- (G) saldos_credito: mora y aging con fechas simuladas
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  v_n int := 100;
begin
  perform kt.como(1);
  -- dias de atraso de la cuota mas antigua = d (primer vencimiento = hoy - d), gracia 0
  for r in select * from (values (0, 'al_dia'), (1, '1_7'), (7, '1_7'), (8, '8_15'), (15, '8_15'), (16, '16_30'), (30, '16_30'), (31, 'mas_30'), (45, 'mas_30')) v(d, rango) loop
    v_n := v_n + 1;
    perform kt.crear(kt.cj(v_n, 6, 1, array[1000, 1000]::bigint[], 0, kt.hoy() - r.d - 1, 1));
    perform kt.afirma((select dias_mora = r.d and rango_aging = r.rango from kuadra.saldos_credito where credito_id = kt.id('cred', v_n)),
                      format('(G) %s dias de atraso => rango %s', r.d, r.rango));
  end loop;
  -- dias de gracia
  perform kt.crear(kt.cj(150, 6, 1, array[1000, 1000]::bigint[], 0, kt.hoy() - 11, 1,
                         '{"modalidad":"cuota_fija","frecuencia":"diaria","dias_gracia":5}'));
  perform kt.afirma((select dias_mora = 5 and rango_aging = '1_7' from kuadra.saldos_credito where credito_id = kt.id('cred', 150)), '(G) 10 dias de atraso con 5 de gracia => 5 dias de mora (1_7)');
  perform kt.crear(kt.cj(151, 6, 1, array[1000, 1000]::bigint[], 0, kt.hoy() - 4, 1,
                         '{"modalidad":"cuota_fija","frecuencia":"diaria","dias_gracia":5}'));
  perform kt.afirma((select dias_mora = 0 and rango_aging = 'al_dia' from kuadra.saldos_credito where credito_id = kt.id('cred', 151)), '(G) atraso dentro de la gracia => al dia');
  -- credito a futuro: al dia, con proxima cuota
  perform kt.crear(kt.cj(152, 6, 1, array[1000, 1000, 1000]::bigint[], 0, null, 7));
  perform kt.afirma((select dias_mora = 0 and rango_aging = 'al_dia' and proxima_cuota_vencimiento = kt.hoy() + 7 and proxima_cuota_saldo = 1000
                            and cuotas_pendientes = 3 and cuotas_pagadas = 0 and total = 3000 and pagado = 0 and saldo = 3000
                       from kuadra.saldos_credito where credito_id = kt.id('cred', 152)), '(G) credito al dia: proxima cuota, totales y conteos');
  -- pagar la cuota mas antigua desplaza la mora a la siguiente
  perform kt.root();
  perform kt.pago(60, 108, 1, 'efectivo', null, 1000);                 -- credito 108: 31 dias de atraso
  perform kt.afirma((select dias_mora = 30 and rango_aging = '16_30' and cuotas_pagadas = 1 and cuotas_pendientes = 1 and pagado = 1000 and saldo = 1000
                       from kuadra.saldos_credito where credito_id = kt.id('cred', 108)), '(G) pagar la cuota mas antigua: la mora pasa a la siguiente cuota (30 dias)');
  perform kt.pago(61, 108, 1, 'efectivo', null, 1000);
  perform kt.afirma((select dias_mora = 0 and rango_aging = 'al_dia' and saldo = 0 and proxima_cuota_vencimiento is null and estado = 'pagado'
                       from kuadra.saldos_credito where credito_id = kt.id('cred', 108)), '(G) credito pagado: sin mora ni proxima cuota');
  -- pago parcial no cambia la antiguedad de la mora
  perform kt.pago(62, 107, 1, 'efectivo', null, 400);                  -- credito 107: 30 dias
  perform kt.afirma((select dias_mora = 30 and proxima_cuota_saldo = 600 from kuadra.saldos_credito where credito_id = kt.id('cred', 107)), '(G) un pago parcial reduce el saldo de la cuota pero no la mora');
  -- zona horaria de la organizacion: con UTC+14 "hoy" cambia
  update kuadra.organizaciones set zona_horaria = 'Pacific/Kiritimati' where id = kt.id('org', 1);
  perform kt.afirma((select dias_mora = (timezone('Pacific/Kiritimati', now())::date - (kt.hoy() - 1))
                       from kuadra.saldos_credito where credito_id = kt.id('cred', 102)), '(G) dias_mora calculado con la fecha local de la organizacion');
  update kuadra.organizaciones set zona_horaria = 'America/Bogota' where id = kt.id('org', 1);
end $$;

-- ---------------------------------------------------------------------------
-- (H) RLS de las vistas
-- ---------------------------------------------------------------------------
do $$
begin
  perform kt.como(3);
  perform kt.afirma(kt.n('select count(*) from kuadra.saldos_credito') > 0
                    and kt.n('select count(*) from kuadra.saldos_credito where ruta_id <> ' || quote_literal(kt.id('ruta', 1))) = 0, '(H) el cobrador solo ve saldos_credito de su ruta');
  perform kt.como(4);
  perform kt.afirma(kt.n('select count(*) from kuadra.saldos_credito') = 0, '(H) el cobrador de otra ruta no ve saldos_credito ajenos');
  perform kt.afirma(kt.n('select count(*) from kuadra.pagos_saldo_a_favor') = 0, '(H) el cobrador de otra ruta no ve saldos a favor ajenos');
  perform kt.como(2);
  perform kt.afirma(kt.n('select count(*) from kuadra.saldos_credito') = 0, '(H) otra organizacion no ve saldos_credito');
  perform kt.como(6);
  perform kt.afirma(kt.n('select count(*) from kuadra.saldos_credito') = 0, '(H) el bodeguero no ve saldos_credito');
  perform kt.como(5);
  perform kt.afirma(kt.n('select count(*) from kuadra.saldos_credito') > 0, '(H) el supervisor ve saldos_credito de su ruta');
  perform kt.como(1);
  perform kt.afirma(kt.n('select count(*) from kuadra.saldos_credito') > 0 and kt.n('select count(*) from kuadra.pagos_saldo_a_favor') > 0, '(H) el admin ve saldos_credito y saldos a favor');
  perform kt.anon();
  perform kt.falla('select count(*) from kuadra.saldos_credito', 'permission denied', '(H) anon no lee saldos_credito');
  perform kt.falla('select count(*) from kuadra.pagos_saldo_a_favor', 'permission denied', '(H) anon no lee pagos_saldo_a_favor');
  perform kt.como(3);
  perform kt.falla('insert into kuadra.pagos_asignados (pago_id, org_id, credito_id) values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid())', 'permission denied', '(H) authenticated no escribe el registro de pagos procesados');
  perform kt.root();
  perform kt.falla('delete from kuadra.pagos_asignados', 'Prohibido', '(H) el registro de pagos procesados no se borra');
  perform kt.afirma(kuadra.verificar_cadena_auditoria(kt.id('org', 1)) and kuadra.verificar_cadena_auditoria(kt.id('org', 2)), '(H) la cadena de auditoria sigue integra tras todas las operaciones');
  perform kt.afirma((select tgenabled from pg_trigger where tgname = 'zzz_pagos_asignar' and tgrelid = 'kuadra.pagos'::regclass) = 'A', '(H) el trigger de asignacion es ENABLE ALWAYS');
end $$;

-- ---------------------------------------------------------------------------
-- Resumen
-- ---------------------------------------------------------------------------
do $$
declare v_faltan text;
begin
  select string_agg(l, ',') into v_faltan
    from unnest(array['A','B','C','D','E','F','G','H']) l
   where not exists (select 1 from kt.log where nombre like '(' || l || ')%');
  if v_faltan is not null then
    raise exception 'FAIL - casos sin ningun ok: %', v_faltan;
  end if;
  raise notice 'RESUMEN: % comprobaciones ok en 8 casos (etapa 2B)', (select count(*) from kt.log);
end $$;
