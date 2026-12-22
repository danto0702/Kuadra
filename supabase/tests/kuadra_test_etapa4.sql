-- Pruebas de la etapa 4: bandeja de verificacion, rechazo, pagos de oficina, comprobantes en Storage.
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
-- Datos base. Usuarios: 1 admin A, 2 admin B, 3 cobrador A1, 4 cobrador A2, 5 supervisor A (ruta 1),
-- 6 bodeguero A.
-- ---------------------------------------------------------------------------
create function kt.saldo(p_cred int) returns bigint language sql security definer as $$
  select coalesce(sum(saldo), 0)::bigint from kuadra.saldos_cuota where credito_id = kt.id('cred', p_cred)
$$;
create function kt.cuotas(p_cred int) returns text language sql security definer as $$
  select string_agg(numero || ':' || saldo, ',' order by numero) from kuadra.saldos_cuota where credito_id = kt.id('cred', p_cred)
$$;
-- Credito semanal de n cuotas de 10.000.
create function kt.credito(p_cred int, p_cli int, p_ruta int, p_org int, p_n int) returns void language plpgsql as $$
begin
  perform kuadra.crear_credito(jsonb_build_object(
    'id', kt.id('cred', p_cred), 'org_id', kt.id('org', p_org), 'cliente_id', kt.id('cli', p_cli),
    'ruta_id', kt.id('ruta', p_ruta), 'condiciones', '{"modalidad":"cuota_fija","frecuencia":"semanal"}'::jsonb,
    'capital', 10000 * p_n, 'interes_total', 0, 'fecha_inicio', kt.hoy() - 1,
    'cuotas', (select jsonb_agg(jsonb_build_object('numero', i, 'vencimiento', kt.hoy() + 7 * i, 'valor', 10000))
                 from generate_series(1, p_n) i)));
end $$;
-- Pago digital de campo (como root; el trigger asigna FIFO).
create function kt.digital(p_pago int, p_cred int, p_cli int, p_ruta int, p_cobrador int, p_ses int,
                           p_monto bigint, p_ref text, p_destino text default 'negocio',
                           p_lat float8 default null, p_lng float8 default null) returns void language plpgsql as $$
begin
  insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo,
                            cuenta_destino, monto, banco, referencia, client_created_at, lat, lng)
  values (kt.id('pago', p_pago), kt.id('org', case when p_ruta = 3 then 2 else 1 end), kt.id('cred', p_cred),
          kt.id('cli', p_cli), kt.id('ruta', p_ruta), kt.id('user', p_cobrador), kt.id('ses', p_ses), 'digital',
          p_destino::kuadra.cuenta_destino, p_monto, 'Nequi', p_ref,
          now() - interval '2 hours' + p_pago * interval '11 minutes', p_lat, p_lng);
end $$;
create function kt.alertas(p_bandeja jsonb, p_pago int) returns text[] language sql as $$
  select coalesce(array_agg(a ->> 'codigo'), '{}')
    from jsonb_array_elements(p_bandeja) e
    left join lateral jsonb_array_elements(e -> 'alertas') a on true
   where e -> 'pago' ->> 'id' = kt.id('pago', p_pago)::text
$$;
create function kt.ids(p_bandeja jsonb) returns uuid[] language sql as $$
  select coalesce(array_agg((e -> 'pago' ->> 'id')::uuid), '{}') from jsonb_array_elements(p_bandeja) e
$$;

do $$
declare i int;
begin
  for i in 1..8 loop insert into auth.users (id) values (kt.id('user', i)); end loop;
  insert into kuadra.organizaciones (id, nombre) values (kt.id('org', 1), 'Org A'), (kt.id('org', 2), 'Org B');
  insert into kuadra.perfiles (id, usuario, nombre) values
    (kt.id('user', 1), 'admin.a', 'Admin A'), (kt.id('user', 2), 'admin.b', 'Admin B'),
    (kt.id('user', 3), 'cobra.a1', 'Cobrador A1'), (kt.id('user', 4), 'cobra.a2', 'Cobrador A2'),
    (kt.id('user', 5), 'super.a', 'Supervisor A'), (kt.id('user', 6), 'bodega.a', 'Bodeguero A');
  insert into kuadra.membresias (org_id, perfil_id, rol) values
    (kt.id('org', 1), kt.id('user', 1), 'admin'), (kt.id('org', 2), kt.id('user', 2), 'admin'),
    (kt.id('org', 1), kt.id('user', 3), 'cobrador'), (kt.id('org', 1), kt.id('user', 4), 'cobrador'),
    (kt.id('org', 1), kt.id('user', 5), 'supervisor'), (kt.id('org', 1), kt.id('user', 6), 'bodeguero');
  insert into kuadra.rutas (id, org_id, nombre, cobrador_id) values
    (kt.id('ruta', 1), kt.id('org', 1), 'Ruta A1', kt.id('user', 3)),
    (kt.id('ruta', 2), kt.id('org', 1), 'Ruta A2', kt.id('user', 4)),
    (kt.id('ruta', 3), kt.id('org', 2), 'Ruta B1', null);
  insert into kuadra.membresias (org_id, perfil_id, rol) values (kt.id('org', 2), kt.id('user', 3), 'cobrador');
  insert into kuadra.ruta_supervisores (org_id, ruta_id, perfil_id) values (kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 5));
  insert into kuadra.clientes (id, org_id, ruta_id, nombre, apodo, lat, lng) values
    (kt.id('cli', 1), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 1', 'Tienda 1', 4.6000, -74.0800),
    (kt.id('cli', 2), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 2', null, null, null),
    (kt.id('cli', 3), kt.id('org', 1), kt.id('ruta', 2), 'Cliente 3', null, null, null),
    (kt.id('cli', 4), kt.id('org', 2), kt.id('ruta', 3), 'Cliente B', null, null, null),
    (kt.id('cli', 5), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 5', null, null, null),
    (kt.id('cli', 6), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 6', null, null, null);
  insert into kuadra.sesiones_caja (id, org_id, ruta_id, cobrador_id, fecha) values
    (kt.id('ses', 1), kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 3), kt.hoy()),
    (kt.id('ses', 2), kt.id('org', 1), kt.id('ruta', 2), kt.id('user', 4), kt.hoy()),
    (kt.id('ses', 3), kt.id('org', 2), kt.id('ruta', 3), kt.id('user', 3), kt.hoy()),
    (kt.id('ses', 4), kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 3), kt.hoy() - 1);
end $$;

do $$
begin
  perform kt.como(1);
  perform kt.credito(1, 1, 1, 1, 4);
  perform kt.credito(2, 2, 1, 1, 4);
  perform kt.credito(3, 3, 2, 1, 4);
  perform kt.credito(5, 5, 1, 1, 2);
  perform kt.credito(6, 6, 1, 1, 6);
  perform kt.como(2);
  perform kt.credito(4, 4, 3, 2, 4);
end $$;

-- Cada pago en su propia transaccion (como en la realidad).
do $$ begin perform kt.digital(1, 1, 1, 1, 3, 1, 10000, 'REF-0012345678', 'negocio', 4.6001, -74.0800); end $$;
do $$ begin perform kt.digital(2, 2, 2, 1, 3, 1, 7000, '12 345-678', 'cobrador'); end $$;
do $$ begin perform kt.digital(3, 3, 3, 2, 4, 2, 10000, '99887766'); end $$;
do $$ begin perform kt.digital(4, 4, 4, 3, 3, 3, 10000, '12345678'); end $$;
do $$ begin perform kt.digital(5, 1, 1, 1, 3, 1, 10000, '55501234', 'negocio', 4.6100, -74.0800); end $$;

-- ---------------------------------------------------------------------------
-- (A) permisos de la bandeja
-- ---------------------------------------------------------------------------
do $$
declare v jsonb; e jsonb;
begin
  perform kt.como(1);
  v := kuadra.bandeja_verificacion(kt.id('org', 1));
  perform kt.afirma(kt.ids(v) = array[kt.id('pago', 1), kt.id('pago', 2), kt.id('pago', 3), kt.id('pago', 5)],
                    '(A) el admin ve los pendientes de su organizacion, del mas antiguo al mas nuevo');
  e := v -> 0;
  perform kt.afirma(e -> 'pago' ?& array['id','monto','banco','referencia','cuenta_destino','grupo_pago_id','client_created_at','synced_at','lat','lng','foto_path']
                    and e -> 'cliente' ->> 'apodo' = 'Tienda 1' and e -> 'cobrador' ->> 'nombre' = 'Cobrador A1'
                    and e -> 'ruta' ->> 'nombre' = 'Ruta A1' and (e ->> 'cuota_esperada')::bigint = 10000
                    and (e ->> 'total_pendientes')::int = 4, '(A) la forma de cada elemento sigue el contrato');
  perform kt.como(5);
  perform kt.afirma(kt.ids(kuadra.bandeja_verificacion(kt.id('org', 1))) = array[kt.id('pago', 1), kt.id('pago', 2), kt.id('pago', 5)],
                    '(A) el supervisor solo ve sus rutas');
  perform kt.falla(format('select kuadra.verificar_pago(%L, true)', kt.id('pago', 3)), 'sin permiso', '(A) el supervisor no verifica rutas ajenas');
  perform kt.como(3);
  perform kt.falla(format('select kuadra.bandeja_verificacion(%L)', kt.id('org', 1)), 'Sin permiso', '(A) el cobrador no ve la bandeja');
  perform kt.falla(format('select kuadra.verificar_pago(%L, true)', kt.id('pago', 1)), 'sin permiso', '(A) el cobrador no verifica');
  perform kt.como(6);
  perform kt.falla(format('select kuadra.bandeja_verificacion(%L)', kt.id('org', 1)), 'Sin permiso', '(A) el bodeguero no ve la bandeja');
  perform kt.como(2);
  perform kt.falla(format('select kuadra.bandeja_verificacion(%L)', kt.id('org', 1)), 'Sin permiso', '(A) el admin de otra organizacion no ve nada');
  perform kt.afirma(kt.ids(kuadra.bandeja_verificacion(kt.id('org', 2))) = array[kt.id('pago', 4)], '(A) cada organizacion ve solo lo suyo');
  perform kt.falla(format('select kuadra.verificar_pago(%L, false, ''x'')', kt.id('pago', 1)), 'sin permiso', '(A) otra organizacion no rechaza');
  perform kt.anon();
  perform kt.falla(format('select kuadra.bandeja_verificacion(%L)', kt.id('org', 1)), 'permission denied', '(A) anon no ejecuta la bandeja');
end $$;

do $$
declare v jsonb; v2 jsonb;
begin
  perform kt.como(1);
  v := kuadra.bandeja_verificacion(kt.id('org', 1), 2);
  v2 := kuadra.bandeja_verificacion(kt.id('org', 1), 2, (v -> 1 -> 'pago' ->> 'synced_at')::timestamptz);
  perform kt.afirma(jsonb_array_length(v) = 2 and kt.ids(v2) = array[kt.id('pago', 3), kt.id('pago', 5)], '(A) pagina con p_limite y p_despues');
end $$;

-- ---------------------------------------------------------------------------
-- (B) alertas
-- ---------------------------------------------------------------------------
do $$
declare v jsonb; a text[];
begin
  perform kt.como(1);
  v := kuadra.bandeja_verificacion(kt.id('org', 1));
  a := kt.alertas(v, 1);
  perform kt.afirma('referencia_parecida' = any(a), '(B) referencia parecida ignorando ceros, letras y guiones');
  perform kt.afirma('sin_foto' = any(a) and not 'lejos' = any(a) and not 'monto_distinto' = any(a) and not 'cuenta_cobrador' = any(a),
                    '(B) pago normal: sin foto, sin las demas alertas');
  a := kt.alertas(v, 2);
  perform kt.afirma('referencia_parecida' = any(a) and 'cuenta_cobrador' = any(a) and 'monto_distinto' = any(a),
                    '(B) cuenta personal y monto distinto a la cuota');
  a := kt.alertas(v, 3);
  perform kt.afirma(not 'referencia_parecida' = any(a), '(B) una referencia distinta no se marca');
  perform kt.afirma('lejos' = any(kt.alertas(v, 5)), '(B) registrado a mas de 500 m');
  perform kt.afirma(not 'muchos_digitales' = any(kt.alertas(v, 1)) and not 'caja_cerrada' = any(kt.alertas(v, 1))
                    and not 'rechazos_previos' = any(kt.alertas(v, 1)), '(B) sin rafaga, caja cerrada ni rechazos aun');
end $$;

-- distancia pequena (un digito cambiado) y rafaga de digitales
do $$ begin perform kt.digital(6, 6, 6, 1, 3, 1, 10000, '99887760'); end $$;
do $$
declare i int;
begin
  for i in 0..4 loop
    perform kt.digital(20 + i, 6, 6, 1, 3, 1, 1000, (70000000 + i * 13579)::text);
  end loop;
  update kuadra.pagos set estado_verificacion = estado_verificacion where false;
end $$;
do $$
declare v jsonb; i int;
begin
  -- cinco cobros en el mismo minuto
  for i in 0..4 loop
    insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo,
                              cuenta_destino, monto, banco, referencia, client_created_at)
    values (kt.id('pago', 30 + i), kt.id('org', 1), kt.id('cred', 6), kt.id('cli', 6), kt.id('ruta', 1), kt.id('user', 3),
            kt.id('ses', 4), 'digital', 'negocio', 100, 'Nequi', 'R' || i || '-AAAA', now() - interval '1 day' + i * interval '10 seconds');
  end loop;
  perform kt.como(1);
  v := kuadra.bandeja_verificacion(kt.id('org', 1));
  perform kt.afirma('referencia_parecida' = any(kt.alertas(v, 6)), '(B) referencia a un digito de distancia');
  perform kt.afirma('muchos_digitales' = any(kt.alertas(v, 30)), '(B) muchos digitales en poco tiempo');
  perform kt.root();
end $$;

-- sesion cerrada: se cierra la jornada de ayer
do $$
declare v jsonb;
begin
  perform kt.como(1);
  perform kuadra.cerrar_sesion_caja(kt.id('ses', 4), 0);
  v := kuadra.bandeja_verificacion(kt.id('org', 1));
  perform kt.afirma('caja_cerrada' = any(kt.alertas(v, 30)), '(B) alerta de caja cerrada');
  perform kuadra.verificar_pago(kt.id('pago', 30), true);
  perform kuadra.verificar_pago(kt.id('pago', 31), false, 'No ingresó al banco');
  perform kt.ok('(B) con la caja cerrada se aprueban y rechazan digitales a cuenta del negocio');
  v := kuadra.bandeja_verificacion(kt.id('org', 1));
  perform kt.afirma('rechazos_previos' = any(kt.alertas(v, 32)), '(B) alerta de rechazos previos del cliente');
  perform kt.root();
end $$;

-- ---------------------------------------------------------------------------
-- (C) rechazo y aprobacion
-- ---------------------------------------------------------------------------
do $$
declare v_antes bigint; v_cuotas text;
begin
  perform kt.como(1);
  perform kt.credito(7, 6, 1, 1, 4);
end $$;
do $$ begin perform kt.digital(40, 7, 6, 1, 3, 1, 15000, '40404040'); end $$;
do $$
begin
  perform kt.afirma(kt.saldo(7) = 25000 and kt.cuotas(7) = '1:0,2:5000,3:10000,4:10000', '(C) el pago por verificar descuenta de una vez');
  perform kt.como(1);
  perform kt.falla(format('select kuadra.verificar_pago(%L, false, ''  '')', kt.id('pago', 40)), 'motivo', '(C) rechazar exige motivo');
  perform kuadra.verificar_pago(kt.id('pago', 40), false, 'Monto incorrecto');
  perform kt.afirma(kt.saldo(7) = 40000 and kt.cuotas(7) = '1:10000,2:10000,3:10000,4:10000', '(C) rechazar restaura exactamente el saldo');
  perform kt.falla(format('select kuadra.verificar_pago(%L, true)', kt.id('pago', 40)), 'pendiente de verificacion', '(C) no se aprueba un rechazado');
  perform kt.falla(format('select kuadra.verificar_pago(%L, false, ''x'')', kt.id('pago', 40)), 'pendiente de verificacion', '(C) no se rechaza dos veces');
end $$;
do $$ begin perform kt.digital(41, 7, 6, 1, 3, 1, 15000, '40404040'); end $$;
do $$
declare v_saldo bigint; v_cuotas text;
begin
  perform kt.ok('(C) rechazado el pago, su referencia queda libre');
  v_saldo := kt.saldo(7); v_cuotas := kt.cuotas(7);
  perform kt.como(1);
  perform kuadra.verificar_pago(kt.id('pago', 41), true);
  perform kt.afirma(kt.saldo(7) = v_saldo and kt.cuotas(7) = v_cuotas, '(C) aprobar no cambia el saldo');
  perform kt.falla(format('select kuadra.verificar_pago(%L, true)', kt.id('pago', 41)), 'pendiente de verificacion', '(C) no se verifica dos veces');
  perform kt.falla(format('select kuadra.verificar_pago(%L, false, ''x'')', kt.id('pago', 41)), 'pendiente de verificacion', '(C) un verificado no se rechaza');
end $$;

-- Sobrante: credito 5 (20.000). Pago de 15.000 y otro de 15.000 (sobran 10.000).
do $$ begin perform kt.digital(50, 5, 5, 1, 3, 1, 15000, '50505050'); end $$;
do $$ begin perform kt.digital(51, 5, 5, 1, 3, 1, 15000, '61616161'); end $$;
do $$
begin
  perform kt.afirma(kt.saldo(5) = 0 and (select sobrante from kuadra.pagos_saldo_a_favor where pago_id = kt.id('pago', 51)) = 10000, '(C) el excedente queda como saldo a favor');
  perform kt.afirma((select estado = 'pagado' from kuadra.creditos where id = kt.id('cred', 5)), '(C) credito pagado');
  perform kt.como(1);
  perform kuadra.verificar_pago(kt.id('pago', 50), false, 'Comprobante adulterado');
  perform kt.root();
  perform kt.afirma(kt.saldo(5) = 5000 and kt.cuotas(5) = '1:0,2:5000', '(C) al rechazar, el saldo a favor del otro pago se reaplica exacto');
  perform kt.afirma(not exists (select 1 from kuadra.pagos_saldo_a_favor where credito_id = kt.id('cred', 5)), '(C) ya no queda saldo a favor');
  perform kt.afirma((select estado = 'activo' from kuadra.creditos where id = kt.id('cred', 5)), '(C) el credito vuelve a activo');
  perform kt.afirma((select sum(monto) from kuadra.asignaciones_pago where credito_id = kt.id('cred', 5) and revertida_en is null) = 15000, '(C) asignaciones vigentes = lo efectivamente pagado');
end $$;

-- sesion cerrada con cuenta del cobrador (etapa 5): se resuelve con reintegro, sin tocar el arqueo
do $$
begin
  insert into kuadra.sesiones_caja (id, org_id, ruta_id, cobrador_id, fecha) values
    (kt.id('ses', 5), kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 3), kt.hoy() - 2);
  perform kt.digital(60, 7, 6, 1, 3, 5, 1000, '60606060', 'cobrador');
end $$;
do $$
begin
  perform kt.como(1);
  perform kuadra.cerrar_sesion_caja(kt.id('ses', 5), 0);
  perform kuadra.verificar_pago(kt.id('pago', 60), false, 'x', 1000);   -- el faltante se le desconto
  perform kt.afirma((select efectivo_esperado = 1000 and estado = 'cerrada' from kuadra.sesiones_caja where id = kt.id('ses', 5))
                    and (select count(*) from kuadra.cuenta_cobrador where pago_id = kt.id('pago', 60) and monto = 1000
                           and tipo = 'abono' and origen = 'reintegro_rechazo_post_cierre') = 1,
                    '(C) caja cerrada: rechazar un digital a cuenta del cobrador no toca el arqueo y le reintegra lo que respondio');
end $$;

-- ---------------------------------------------------------------------------
-- (D) registrar_pago_oficina y novedades de ruta
-- ---------------------------------------------------------------------------
do $$
declare v jsonb; v_id uuid := kt.id('pago', 70); p jsonb; v_saldo bigint; t0 timestamptz := now() - interval '1 microsecond';
begin
  p := jsonb_build_object('id', v_id, 'org_id', kt.id('org', 1), 'credito_id', kt.id('cred', 2), 'metodo', 'digital',
                          'monto', 5000, 'banco', 'Bancolombia', 'referencia', 'OF-7070707');
  v_saldo := kt.saldo(2);
  perform kt.como(3);
  perform kt.falla(format('select kuadra.registrar_pago_oficina(%L)', p), 'sin permiso', '(D) el cobrador no registra en oficina');
  perform kt.como(2);
  perform kt.falla(format('select kuadra.registrar_pago_oficina(%L)', p), 'sin permiso', '(D) otra organizacion no registra');
  perform kt.como(5);
  perform kt.falla(format('select kuadra.registrar_pago_oficina(%L)', p || jsonb_build_object('credito_id', kt.id('cred', 3))), 'sin permiso', '(D) supervisor: no en rutas ajenas');
  perform kt.como(1);
  perform kt.falla(format('select kuadra.registrar_pago_oficina(%L)', p || '{"monto": 999999}'), 'supera el saldo', '(D) no supera el saldo');
  perform kt.falla(format('select kuadra.registrar_pago_oficina(%L)', p || '{"monto": 10.5}'), 'entero', '(D) el monto es entero');
  perform kt.falla(format('select kuadra.registrar_pago_oficina(%L)', p - 'referencia'), 'referencia', '(D) digital exige referencia');
  perform kt.afirma(kuadra.registrar_pago_oficina(p) = v_id, '(D) el admin registra el pago');
  perform kt.afirma(kuadra.registrar_pago_oficina(p) = v_id, '(D) repetir devuelve el mismo (idempotente)');
  perform kt.afirma(kt.saldo(2) = v_saldo - 5000, '(D) se descuenta una sola vez');
  perform kt.falla(format('select kuadra.registrar_pago_oficina(%L)', p || '{"monto": 4000}'), 'datos distintos', '(D) mismo id con otros datos falla');
  perform kt.falla(format('select kuadra.registrar_pago_oficina(%L)', p || jsonb_build_object('id', kt.id('pago', 71))), 'pagos_referencia_uq', '(D) referencia duplicada');
  perform kuadra.registrar_pago_oficina(p || jsonb_build_object('id', kt.id('pago', 72), 'metodo', 'efectivo', 'monto', 1000));
  perform kt.root();
  perform kt.afirma((select origen = 'oficina' and estado_verificacion = 'verificado' and verificado_por = kt.id('user', 1)
                        and sesion_caja_id is null and cobrador_id is null and cuenta_destino = 'negocio'
                       from kuadra.pagos where id = v_id), '(D) digital de oficina: verificado, sin sesion ni cobrador');
  perform kt.afirma((select estado_verificacion = 'no_aplica' and sesion_caja_id is null and referencia is null
                       from kuadra.pagos where id = kt.id('pago', 72)), '(D) efectivo de oficina sin sesion');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.auditoria where accion = ''registrar_pago_oficina'' and fila_id = %L', v_id)) = 1, '(D) queda auditado una vez');

  perform kt.como(3);
  v := kuadra.descargar_ruta(kt.id('ruta', 1));
  perform kt.afirma(jsonb_array_length(v -> 'pagos_oficina') = 2 and (v -> 'pagos_oficina' -> 0 ->> 'cliente_id') = kt.id('cli', 2)::text,
                    '(D) el cobrador descarga los pagos de oficina de hoy');
  perform kt.afirma((select bool_and(r ->> 'motivo' is not null) and count(*) >= 2 from jsonb_array_elements(v -> 'rechazos') r),
                    '(D) el cobrador recibe sus rechazos con motivo');
  v := kuadra.novedades_ruta(kt.id('ruta', 1), t0);
  perform kt.afirma(jsonb_array_length(v -> 'pagos_oficina') = 2 and jsonb_array_length(v -> 'rechazos') = 0, '(D) novedades desde un momento dado');
  v := kuadra.novedades_ruta(kt.id('ruta', 1), clock_timestamp());
  perform kt.afirma(jsonb_array_length(v -> 'pagos_oficina') = 0, '(D) sin novedades posteriores');
  perform kt.falla(format('select kuadra.novedades_ruta(%L)', kt.id('ruta', 2)), 'Ruta no disponible', '(D) no ve novedades de otra ruta');
  perform kt.anon();
  perform kt.falla(format('select kuadra.registrar_pago_oficina(%L)', p), 'permission denied', '(D) anon no registra');
end $$;

-- ---------------------------------------------------------------------------
-- (E) Storage
-- ---------------------------------------------------------------------------
do $$
declare
  v_a1 text := kt.id('org', 1) || '/pagos/' || kt.id('pago', 1) || '.webp';
  v_a2 text := kt.id('org', 1) || '/pagos/' || kt.id('pago', 3) || '.webp';
  v_b  text := kt.id('org', 2) || '/pagos/' || kt.id('pago', 4) || '.webp';
  v_g  text := kt.id('org', 1) || '/gastos/' || kt.id('ee', 1) || '.webp';
  q text := 'insert into storage.objects (bucket_id, name) values (''kuadra-comprobantes'', %L)';
  v jsonb;
begin
  insert into kuadra.gastos (id, org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto)
  values (kt.id('ee', 1), kt.id('org', 1), kt.id('ses', 1), kt.id('ruta', 1), kt.id('user', 3), 'gasolina', 5000);
  perform kt.afirma((select not public and file_size_limit = 307200 and allowed_mime_types = array['image/webp','image/jpeg']
                       from storage.buckets where id = 'kuadra-comprobantes'), '(E) bucket privado de 300 KB, solo webp y jpeg');
  perform kt.como(3);
  execute format(q, v_a1);
  perform kt.ok('(E) el cobrador sube el comprobante de su pago');
  execute format(q, v_g);
  perform kt.ok('(E) y el recibo de su gasto');
  perform kt.falla(format(q, v_a2), 'row-level security', '(E) no sube para pagos de otro cobrador');
  perform kt.falla(format(q, kt.id('org', 1) || '/pagos/' || kt.id('pago', 999) || '.webp'), 'row-level security', '(E) no sube para un pago inexistente');
  perform kt.falla(format(q, kt.id('org', 2) || '/pagos/' || kt.id('pago', 1) || '.webp'), 'row-level security', '(E) no cruza organizaciones');
  perform kt.falla(format(q, kt.id('org', 1) || '/otros/x.webp'), 'row-level security', '(E) ruta con otra forma no pasa');
  perform kt.falla(format('insert into storage.objects (bucket_id, name) values (''otro'', %L)', v_a1), 'violates', '(E) las politicas no abren otros buckets');
  perform kt.afirma(kt.n('select count(*) from storage.objects') = 2, '(E) el cobrador lee lo suyo');
  update storage.objects set name = name || 'x';
  delete from storage.objects;
  perform kt.afirma(kt.n('select count(*) from storage.objects') = 2, '(E) sin update ni delete');
  perform kt.como(4);
  perform kt.afirma(kt.n('select count(*) from storage.objects') = 0, '(E) otro cobrador no lee');
  execute format(q, v_a2);
  perform kt.como(5);
  perform kt.afirma(kt.n('select count(*) from storage.objects') = 2, '(E) el supervisor lee solo sus rutas');
  perform kt.como(1);
  perform kt.afirma(kt.n('select count(*) from storage.objects') = 3, '(E) el admin lee los de su organizacion');
  v := kuadra.bandeja_verificacion(kt.id('org', 1));
  perform kt.afirma(v -> 0 -> 'pago' ->> 'foto_path' = v_a1 and not 'sin_foto' = any(kt.alertas(v, 1)), '(E) la bandeja devuelve la foto subida');
  perform kt.como(2);
  perform kt.afirma(kt.n('select count(*) from storage.objects') = 0, '(E) otra organizacion no lee');
  execute format(q, v_b);
  perform kt.ok('(E) el admin sube para un pago de su organizacion');
  perform kt.anon();
  perform kt.falla(format(q, v_a1), 'permission denied', '(E) anon no sube');
end $$;

-- ---------------------------------------------------------------------------
-- (F) rendimiento (500 pendientes, con historial) y auditoria
-- ---------------------------------------------------------------------------
do $$ begin perform kt.como(1); perform kt.credito(8, 2, 1, 1, 600); end $$;
do $$
begin
  insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo,
                            cuenta_destino, monto, banco, referencia, client_created_at, synced_at)
  select kt.id('pago', 1000 + i), kt.id('org', 1), kt.id('cred', 8), kt.id('cli', 2), kt.id('ruta', 1), kt.id('user', 3),
         kt.id('ses', 1), 'digital', 'negocio', 100, 'Nequi', (('x' || substr(md5(i::text), 1, 8))::bit(32)::bigint + 1000000000)::text,
         now() - i * interval '3 minutes', now() - i * interval '3 minutes'
    from generate_series(1, 500) i;
end $$;
analyze;
do $$
declare v jsonb; t timestamptz; ms numeric; lim int;
begin
  perform kt.como(1);
  foreach lim in array array[50, 500] loop
    perform kuadra.bandeja_verificacion(kt.id('org', 1), lim);
    t := clock_timestamp();
    v := kuadra.bandeja_verificacion(kt.id('org', 1), lim);
    ms := extract(epoch from clock_timestamp() - t) * 1000;
    raise notice 'bandeja con % pendientes, limite %: % ms', v -> 0 ->> 'total_pendientes', lim, round(ms, 1);
    perform kt.afirma(jsonb_array_length(v) = least(lim, (v -> 0 ->> 'total_pendientes')::int) and ms < case when lim <= 50 then 300 else 1000 end,
      '(F) responde en menos de ' || case when lim <= 50 then 300 else 1000 end || ' ms (limite ' || lim || '; la app pide paginas de 50)');
  end loop;
  perform kt.root();
  perform kt.afirma(kuadra.verificar_cadena_auditoria(kt.id('org', 1)) and kuadra.verificar_cadena_auditoria(kt.id('org', 2)), '(F) la cadena de auditoria sigue integra');
end $$;

do $$
declare v_faltan text;
begin
  select string_agg(l, ',') into v_faltan
    from unnest(array['A','B','C','D','E','F']) l
   where not exists (select 1 from kt.log where nombre like '(' || l || ')%');
  if v_faltan is not null then
    raise exception 'FAIL - casos sin ningun ok: %', v_faltan;
  end if;
  raise notice 'RESUMEN: % comprobaciones ok en 6 casos (etapa 4)', (select count(*) from kt.log);
end $$;
