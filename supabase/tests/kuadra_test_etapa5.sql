-- Pruebas de la etapa 5: cierre de caja, arqueo ciego, congelamiento y cuenta del cobrador.
-- Mismo mini framework que las otras pruebas; corre en su propia base (ver correr.sh, que pasa -v casos).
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

create table kt.casos as select :'casos'::jsonb as j;
create table kt.v (k text primary key, v uuid not null);
grant select on kt.casos to public;
grant select, insert on kt.v to public;
create function kt.g(p_k text) returns uuid language sql stable as $$ select v from kt.v where k = p_k $$;
create function kt.saldo(p_cred int) returns bigint language sql security definer as $$
  select coalesce(sum(saldo), 0)::bigint from kuadra.saldos_cuota where credito_id = kt.id('cred', p_cred)
$$;
create function kt.ses(p_k text) returns kuadra.sesiones_caja language sql security definer as $$
  select * from kuadra.sesiones_caja where id = kt.g(p_k)
$$;
create function kt.cargos(p_cobrador int) returns bigint language sql security definer as $$
  select coalesce(sum(case when tipo = 'cargo' then monto else -monto end), 0)::bigint
    from kuadra.cuenta_cobrador where cobrador_id = kt.id('user', p_cobrador)
$$;
-- Cobro de campo con el rol ACTUAL (la RLS y los triggers aplican), idempotente como la app.
-- El credito, el cliente y la ruta se toman de p_n (ruta n -> cliente n -> credito n).
create function kt.cobro(p_pago int, p_ses text, p_n int, p_monto bigint, p_destino text default null,
                         p_hace interval default '30 minutes', p_ref text default null) returns void language plpgsql as $$
begin
  insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo,
                            cuenta_destino, monto, banco, referencia, client_created_at, grupo_pago_id)
  values (kt.id('pago', p_pago), kt.id('org', 1), kt.id('cred', p_n), kt.id('cli', p_n), kt.id('ruta', p_n),
          auth.uid(), kt.g(p_ses), case when p_destino is null then 'efectivo' else 'digital' end::kuadra.metodo_pago,
          p_destino::kuadra.cuenta_destino, p_monto, case when p_destino is not null then 'Nequi' end,
          case when p_destino is not null then coalesce(p_ref, 'E5-' || p_pago) end, now() - p_hace,
          kt.id('pago', p_pago))
  on conflict (id) do nothing;
end $$;
create function kt.gasto(p_id int, p_ses text, p_n int, p_monto bigint, p_foto boolean default false,
                         p_pide boolean default false, p_hace interval default '30 minutes') returns void language plpgsql as $$
begin
  insert into kuadra.gastos (id, org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto, requiere_aprobacion,
                             foto_recibo_path, client_created_at)
  values (kt.id('gasto', p_id), kt.id('org', 1), kt.g(p_ses), kt.id('ruta', p_n), auth.uid(), 'gasolina', p_monto,
          p_pide, case when p_foto then 'recibos/e5.webp' end, now() - p_hace)
  on conflict (id) do nothing;
end $$;
create function kt.mov(p_id int, p_ses text, p_tipo text, p_monto bigint, p_hace interval default '30 minutes')
returns uuid language plpgsql as $$
begin
  return kuadra.registrar_movimiento_caja(jsonb_build_object(
    'id', kt.id('mov', p_id), 'sesion_caja_id', kt.g(p_ses), 'tipo', p_tipo, 'monto', p_monto,
    'client_created_at', now() - p_hace));
end $$;

-- ---------------------------------------------------------------------------
-- Datos. Usuarios: 1 admin A, 2 admin B, 3 cobrador A1, 4 cobrador A2, 5 supervisor A (ruta 1),
-- 6 bodeguero A, 7 cobrador B, 8 cobrador A3. Rutas: 1 (A1), 2 (A2), 4 (A3) de la org A; 3 de la org B.
-- ---------------------------------------------------------------------------
do $$
declare i int;
begin
  for i in 1..8 loop insert into auth.users (id) values (kt.id('user', i)); end loop;
  insert into kuadra.organizaciones (id, nombre) values (kt.id('org', 1), 'Org A'), (kt.id('org', 2), 'Org B');
  insert into kuadra.perfiles (id, usuario, nombre)
  select kt.id('user', n), 'usuario' || n, 'Persona ' || n from generate_series(1, 8) n;
  insert into kuadra.membresias (org_id, perfil_id, rol)
  select kt.id('org', x.o), kt.id('user', x.u), x.r::kuadra.rol_miembro
    from (values (1, 1, 'admin'), (2, 2, 'admin'), (1, 3, 'cobrador'), (1, 4, 'cobrador'), (1, 5, 'supervisor'),
                 (1, 6, 'bodeguero'), (2, 7, 'cobrador'), (1, 8, 'cobrador')) x(o, u, r);
  insert into kuadra.rutas (id, org_id, nombre, cobrador_id) values
    (kt.id('ruta', 1), kt.id('org', 1), 'Ruta 1', kt.id('user', 3)),
    (kt.id('ruta', 2), kt.id('org', 1), 'Ruta 2', kt.id('user', 4)),
    (kt.id('ruta', 3), kt.id('org', 2), 'Ruta B', kt.id('user', 7)),
    (kt.id('ruta', 4), kt.id('org', 1), 'Ruta 4', kt.id('user', 8)),
    (kt.id('ruta', 5), kt.id('org', 1), 'Ruta sin cobrador', null);
  insert into kuadra.ruta_supervisores (org_id, ruta_id, perfil_id) values (kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 5));
  insert into kuadra.clientes (id, org_id, ruta_id, nombre)
  select kt.id('cli', n), kt.id('org', 1), kt.id('ruta', n), 'Cliente ' || n from unnest(array[1, 2, 4]) n;
end $$;
do $$
declare n int;
begin
  perform kt.como(1);
  foreach n in array array[1, 2, 4] loop
    perform kuadra.crear_credito(jsonb_build_object(
      'id', kt.id('cred', n), 'org_id', kt.id('org', 1), 'cliente_id', kt.id('cli', n), 'ruta_id', kt.id('ruta', n),
      'condiciones', '{"modalidad":"cuota_fija","frecuencia":"semanal"}'::jsonb,
      'capital', 1000000, 'interes_total', 0, 'fecha_inicio', kt.hoy() - 1,
      'cuotas', (select jsonb_agg(jsonb_build_object('numero', i, 'vencimiento', kt.hoy() + 7 * i, 'valor', 10000))
                   from generate_series(1, 100) i)));
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- (A) abrir caja
-- ---------------------------------------------------------------------------
do $$
declare v jsonb;
begin
  perform kt.como(3);
  perform kt.falla(format('select kuadra.abrir_caja(%L, 1000)', kt.id('ruta', 1)), 'sin permiso', '(A) el cobrador no abre su caja');
  perform kt.como(2);
  perform kt.falla(format('select kuadra.abrir_caja(%L, 1000)', kt.id('ruta', 1)), 'sin permiso', '(A) otra organizacion no abre');
  perform kt.como(6);
  perform kt.falla(format('select kuadra.abrir_caja(%L, 1000)', kt.id('ruta', 1)), 'sin permiso', '(A) el bodeguero no abre');
  perform kt.anon();
  perform kt.falla(format('select kuadra.abrir_caja(%L, 1000)', kt.id('ruta', 1)), 'permission denied', '(A) anon no abre');
  perform kt.como(5);
  perform kt.falla(format('select kuadra.abrir_caja(%L, 1000)', kt.id('ruta', 2)), 'sin permiso', '(A) el supervisor no abre rutas ajenas');
  perform kt.falla(format('select kuadra.abrir_caja(%L, -1)', kt.id('ruta', 1)), '>= 0', '(A) base negativa');
  perform kt.falla(format('select kuadra.abrir_caja(%L, 1, %L)', kt.id('ruta', 1), kt.hoy() + 1), 'futura', '(A) fecha futura');
  v := kuadra.abrir_caja(kt.id('ruta', 1), (select (j ->> 'base_inicial')::bigint from kt.casos));
  insert into kt.v values ('s1', (v ->> 'sesion_id')::uuid);
  perform kt.afirma((v ->> 'creada')::boolean and v ->> 'fecha' = kt.hoy()::text and v ->> 'estado' = 'abierta',
                    '(A) el supervisor abre su ruta con la fecha de hoy en la zona de la organizacion');
  v := kuadra.abrir_caja(kt.id('ruta', 1), 999);
  perform kt.afirma(not (v ->> 'creada')::boolean and (v ->> 'sesion_id')::uuid = kt.g('s1') and (v ->> 'base_inicial')::bigint = 100000,
                    '(A) abrir dos veces devuelve la misma caja y no cambia la base');
  perform kt.como(1);
  perform kt.falla(format('select kuadra.abrir_caja(%L, 1)', kt.id('ruta', 5)), 'cobrador activo', '(A) una ruta sin cobrador no se abre');
  perform kt.falla(format('select kuadra.abrir_cajas_del_dia(%L, %L::jsonb)', kt.id('org', 1),
      jsonb_build_array(jsonb_build_object('ruta_id', kt.id('ruta', 2), 'base', 0), jsonb_build_object('ruta_id', kt.id('ruta', 5), 'base', 0))),
    'cobrador activo', '(A) abrir varias: si una falla');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.sesiones_caja where ruta_id = %L', kt.id('ruta', 2))) = 0,
                    '(A) ... no queda ninguna a medias');
  perform kt.falla(format('select kuadra.abrir_cajas_del_dia(%L, %L::jsonb)', kt.id('org', 1),
      jsonb_build_array(jsonb_build_object('ruta_id', kt.id('ruta', 3), 'base', 0))), 'sin permiso', '(A) no abre rutas de otra organizacion');
end $$;

-- ---------------------------------------------------------------------------
-- (B) la ecuacion con cifras concretas (tests/casos_caja.json, el mismo caso del telefono)
--     100.000 base + 10.000 inyeccion + 62.000 efectivo + 15.000 digital al cobrador
--     - 40.000 desembolso - 11.000 gastos - 25.000 entregas = 111.000
-- ---------------------------------------------------------------------------
do $$
declare
  c jsonb; e jsonb; i int := 0; g int := 0; m int := 0;
begin
  select j into c from kt.casos;
  -- el desembolso en efectivo sale de crear_credito (y queda como movimiento)
  perform kt.como(1);
  insert into kuadra.clientes (id, org_id, ruta_id, nombre, creado_por)
    values (kt.id('cli', 11), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 11', kt.id('user', 1));
  perform kuadra.crear_credito(jsonb_build_object(
    'id', kt.id('cred', 11), 'org_id', kt.id('org', 1), 'cliente_id', kt.id('cli', 11), 'ruta_id', kt.id('ruta', 1),
    'condiciones', '{"modalidad":"cuota_fija","frecuencia":"semanal"}'::jsonb, 'capital', 40000, 'interes_total', 0,
    'fecha_inicio', kt.hoy(), 'cuotas', jsonb_build_array(jsonb_build_object('numero', 1, 'vencimiento', kt.hoy() + 7, 'valor', 40000)),
    'desembolso', jsonb_build_object('metodo', 'efectivo', 'sesion_caja_id', kt.g('s1'))));
  perform kt.afirma(kt.n(format('select count(*) from kuadra.movimientos_caja where credito_id = %L and tipo = ''desembolso_credito'' and monto = 40000 and estado_confirmacion = ''confirmado''', kt.id('cred', 11))) = 1,
                    '(B) crear_credito con desembolso en efectivo genera el movimiento de caja');
  for e in select value from jsonb_array_elements(c -> 'pagos') loop
    i := i + 1;
    perform kt.como(3);
    perform kt.cobro(100 + i, 's1', 1, (e ->> 'monto')::bigint, e ->> 'cuenta_destino');
    if e ? 'anulado' then perform kuadra.anular_pago(kt.id('pago', 100 + i), 'error'); end if;
    if e ? 'rechazado' then
      perform kt.como(5);
      perform kuadra.verificar_pago(kt.id('pago', 100 + i), false, 'No ingresó');
    end if;
  end loop;
  for e in select value from jsonb_array_elements(c -> 'gastos') loop
    g := g + 1;
    perform kt.como(3);
    perform kt.gasto(g, 's1', 1, (e ->> 'monto')::bigint, true, e ? 'requiere_aprobacion' or e ? 'rechazado');
    perform kt.como(5);
    if e ? 'aprobado' then perform kuadra.resolver_gasto(kt.id('gasto', g), true); end if;
    if e ? 'rechazado' then perform kuadra.resolver_gasto(kt.id('gasto', g), false); end if;
  end loop;
  for e in select value from jsonb_array_elements(c -> 'movimientos') loop
    if e ->> 'tipo' = 'desembolso_credito' then continue; end if;
    m := m + 1;
    if e ->> 'tipo' = 'inyeccion' then
      perform kt.como(1);
    else
      perform kt.como(3);
    end if;
    perform kt.mov(m, 's1', e ->> 'tipo', (e ->> 'monto')::bigint);
    if e ->> 'tipo' = 'entrega_parcial' and e ->> 'estado_confirmacion' <> 'por_confirmar' then
      perform kt.como(5);
      perform kuadra.confirmar_entrega(kt.id('mov', m), e ->> 'estado_confirmacion' = 'confirmado',
                                       case when e ->> 'estado_confirmacion' = 'rechazado' then 'No llegó' end);
    end if;
  end loop;
end $$;

do $$
declare r jsonb; c jsonb; k text; p jsonb; fila jsonb;
begin
  select j -> 'esperado' into c from kt.casos;
  perform kt.como(1);
  r := kuadra.resumen_caja(kt.g('s1'));
  for k in select jsonb_object_keys(c - 'esperado') loop
    perform kt.afirma((r -> 'terminos' ->> k)::bigint = (c ->> k)::bigint, '(B) termino ' || k || ' = ' || (c ->> k));
  end loop;
  perform kt.afirma((r ->> 'esperado')::bigint = (c ->> 'esperado')::bigint, '(B) esperado = ' || (c ->> 'esperado'));
  perform kt.afirma((r -> 'pendientes' ->> 'gastos')::int = 1 and (r -> 'pendientes' ->> 'entregas')::int = 1
                    and (r -> 'informativos' ->> 'digitales_por_verificar')::int = 2,
                    '(B) pendientes que bloquean (gasto y entrega) y digitales por verificar (informativo)');
  p := kuadra.panel_cajas(kt.id('org', 1));
  select value into fila from jsonb_array_elements(p -> 'rutas') where value ->> 'ruta_id' = kt.id('ruta', 1)::text;
  perform kt.afirma((fila ->> 'esperado')::bigint = 111000 and fila ->> 'estado' = 'abierta' and fila -> 'cobrador' ->> 'nombre' = 'Persona 3'
                    and (fila ->> 'gastos_pendientes')::int = 1 and jsonb_array_length(p -> 'rutas') = 4, '(B) panel del dia del admin');
  perform kt.como(5);
  perform kt.afirma(jsonb_array_length(kuadra.panel_cajas(kt.id('org', 1)) -> 'rutas') = 1, '(B) el supervisor solo ve sus rutas en el panel');
  perform kt.como(3);
  r := kuadra.resumen_caja(kt.g('s1'));
  perform kt.afirma(not (r ->> 'oculto')::boolean and (r ->> 'esperado')::bigint = 111000, '(B) sin arqueo ciego el cobrador ve la ecuacion');
  perform kt.falla(format('select kuadra.panel_cajas(%L)', kt.id('org', 1)), 'Sin permiso', '(B) el cobrador no ve el panel');
  perform kt.falla(format('select kuadra.terminos_caja(%L)', kt.g('s1')), 'permission denied', '(B) la funcion interna no se expone');
  perform kt.como(4);
  perform kt.falla(format('select kuadra.resumen_caja(%L)', kt.g('s1')), 'sin permiso', '(B) otro cobrador no ve la caja');
  perform kt.como(2);
  perform kt.falla(format('select kuadra.resumen_caja(%L)', kt.g('s1')), 'sin permiso', '(B) otra organizacion no ve la caja');
  perform kt.falla(format('select kuadra.panel_cajas(%L)', kt.id('org', 1)), 'Sin permiso', '(B) otra organizacion no ve el panel');
  perform kt.como(6);
  perform kt.falla(format('select kuadra.resumen_caja(%L)', kt.g('s1')), 'sin permiso', '(B) el bodeguero no ve cajas');
end $$;

-- ---------------------------------------------------------------------------
-- (C) movimientos: quien puede, confirmacion e idempotencia
-- ---------------------------------------------------------------------------
do $$
declare r jsonb;
begin
  perform kt.como(3);
  perform kt.falla(format('select kt.mov(20, ''s1'', ''inyeccion'', 100)'), 'sin permiso', '(C) el cobrador no registra inyecciones');
  perform kt.falla(format('select kuadra.confirmar_entrega(%L, true)', kt.id('mov', 3)), 'sin permiso', '(C) el cobrador no confirma su entrega');
  perform kt.falla(format('select kt.mov(21, ''s1'', ''desembolso_credito'', 100)'), 'inyeccion o entrega_parcial', '(C) el desembolso no se registra a mano');
  insert into kuadra.movimientos_caja (id, org_id, sesion_caja_id, ruta_id, tipo, monto, estado_confirmacion)
    values (kt.id('mov', 22), kt.id('org', 1), kt.g('s1'), kt.id('ruta', 1), 'entrega_parcial', 500, 'confirmado');
  perform kt.afirma((select estado_confirmacion = 'por_confirmar' and confirmado_por is null from kuadra.movimientos_caja where id = kt.id('mov', 22)),
                    '(C) aunque la mande como confirmada por insercion directa, queda por confirmar');
  perform kt.falla(format('update kuadra.movimientos_caja set estado_confirmacion = ''confirmado'' where id = %L', kt.id('mov', 22)),
                   'permission denied', '(C) el cobrador no la actualiza');
  perform kt.mov(3, 's1', 'entrega_parcial', 6000);
  perform kt.afirma(kt.n(format('select count(*) from kuadra.movimientos_caja where id = %L', kt.id('mov', 3))) = 1, '(C) reintentar la entrega no duplica');
  perform kt.falla(format('select kt.mov(3, ''s1'', ''entrega_parcial'', 7000)'), 'datos distintos', '(C) mismo id con otro monto se rechaza');
  perform kt.como(2);
  perform kt.falla(format('select kuadra.confirmar_entrega(%L, true)', kt.id('mov', 3)), 'sin permiso', '(C) otra organizacion no confirma');
  perform kt.falla(format('select kt.mov(23, ''s1'', ''inyeccion'', 100)'), 'sin permiso', '(C) otra organizacion no inyecta');
  perform kt.como(1);
  perform kt.falla(format('select kuadra.cerrar_caja(%L, 111000)', kt.g('s1')), 'gasto(s) pendiente', '(C) un gasto pendiente bloquea el cierre');
  perform kuadra.resolver_gasto(kt.id('gasto', 4), false);
  perform kt.falla(format('select kuadra.cerrar_caja(%L, 111000)', kt.g('s1')), 'entrega(s) pendiente', '(C) una entrega sin confirmar bloquea el cierre');
  perform kuadra.confirmar_entrega(kt.id('mov', 3), false, 'No llegó el dinero');
  perform kt.falla(format('select kuadra.confirmar_entrega(%L, false, '' '')', kt.id('mov', 22)), 'motivo', '(C) no recibir exige motivo');
  perform kuadra.confirmar_entrega(kt.id('mov', 22), false, 'No llegó');
  perform kt.falla(format('select kuadra.confirmar_entrega(%L, true)', kt.id('mov', 22)), 'pendiente', '(C) no se resuelve dos veces');
  r := kuadra.resumen_caja(kt.g('s1'));
  perform kt.afirma((r ->> 'esperado')::bigint = 111000 and (r -> 'pendientes' ->> 'entregas')::int = 0,
                    '(C) lo no recibido no resta: esperado sigue en 111.000');
  perform kt.root();
  perform kt.falla(format('update kuadra.movimientos_caja set monto = 1 where id = %L', kt.id('mov', 22)), 'ya fue resuelta', '(C) un movimiento resuelto no se edita');
end $$;

-- ---------------------------------------------------------------------------
-- (D) arqueo ciego: el cobrador no puede leer esperado ni diferencia por ninguna via
-- ---------------------------------------------------------------------------
do $$
declare v jsonb; d jsonb;
begin
  perform kt.como(1);
  update kuadra.organizaciones set config = '{"arqueo_ciego": true}' where id = kt.id('org', 1);
  v := kuadra.abrir_cajas_del_dia(kt.id('org', 1), jsonb_build_array(
         jsonb_build_object('ruta_id', kt.id('ruta', 2), 'base', 0),
         jsonb_build_object('ruta_id', kt.id('ruta', 4), 'base', 50000)));
  insert into kt.v values ('s2', (v -> 0 ->> 'sesion_id')::uuid), ('s4', (v -> 1 ->> 'sesion_id')::uuid);
  perform kt.afirma((kt.ses('s2')).arqueo_ciego and (kt.ses('s4')).base_inicial = 50000, '(D) abrir varias rutas de una vez, con arqueo ciego');
  perform kt.como(4);
  perform kt.cobro(201, 's2', 2, 20000);
  perform kt.cobro(202, 's2', 2, 15000, 'cobrador');
  v := kuadra.resumen_caja(kt.g('s2'));
  perform kt.afirma((v ->> 'oculto')::boolean and v -> 'esperado' = 'null' and v -> 'terminos' = 'null' and v -> 'diferencia' = 'null'
                    and not v ? 'movimientos', '(D) resumen_caja no revela esperado, terminos ni diferencia');
  perform kt.afirma((select efectivo_esperado is null and diferencia is null and cierre_terminos is null
                       from kuadra.sesiones_caja where id = kt.g('s2')), '(D) select directo a sesiones_caja: sin esperado ni diferencia');
  d := kuadra.descargar_ruta(kt.id('ruta', 2));
  perform kt.afirma((d -> 'sesion_abierta' ->> 'arqueo_ciego')::boolean and d::text not like '%efectivo_esperado%'
                    and d::text not like '%"diferencia"%' and d::text not like '%"esperado"%',
                    '(D) descargar_ruta no trae esperado ni diferencia');
  perform kt.afirma(kt.n('select count(*) from kuadra.auditoria') = 0, '(D) el cobrador no lee la auditoria');
  perform kt.falla(format('select kuadra.panel_cajas(%L)', kt.id('org', 1)), 'Sin permiso', '(D) ni el panel');
  perform kt.falla(format('select kuadra.cerrar_caja(%L, 0)', kt.g('s2')), 'sin permiso', '(D) ni puede tantear cerrando');
  perform kt.falla(format('select * from kuadra.cerrar_sesion_caja(%L, 0)', kt.g('s2')), 'sin permiso', '(D) ni con la firma antigua');
  perform kt.falla(format('select kuadra.cerrar_caja_interno(%L, 0, null, null, true)', kt.g('s2')), 'permission denied', '(D) ni con la funcion interna');
  perform kt.falla(format('select kuadra.pendientes_caja(%L)', kt.g('s2')), 'permission denied', '(D) ni pendientes internos');
  perform kt.como(1);
  perform kt.afirma((kuadra.resumen_caja(kt.g('s2')) ->> 'esperado')::bigint = 35000, '(D) el admin si ve el esperado (35.000)');
  perform kt.root();
  perform kt.falla(format('update kuadra.sesiones_caja set efectivo_esperado = 1 where id = %L', kt.g('s2')), 'sesiones_sin_cierre_chk',
                   '(D) sin cierre no se puede guardar un esperado');
end $$;

-- ---------------------------------------------------------------------------
-- (E) precierre: idempotente; lo creado antes entra, lo creado despues no
-- ---------------------------------------------------------------------------
do $$
declare v jsonb; v2 jsonb;
begin
  perform kt.como(3);
  perform kt.falla(format('select kuadra.precerrar_caja(%L, 1, %L)', kt.g('s2'), kt.id('pre', 9)), 'sin permiso', '(E) un cobrador no precierra la caja de otro');
  perform kt.como(1);
  perform kt.falla(format('select kuadra.precerrar_caja(%L, 1, %L)', kt.g('s2'), kt.id('pre', 9)), 'sin permiso', '(E) el precierre es del cobrador');
  perform kt.como(4);
  perform kt.falla(format('select kuadra.precerrar_caja(%L, -5, %L)', kt.g('s2'), kt.id('pre', 9)), '>= 0', '(E) declarado negativo');
  -- un telefono con la hora adelantada no corre el corte del precierre (se prueba y se deshace)
  begin
    perform kuadra.precerrar_caja(kt.g('s2'), 1, kt.id('pre', 8), now() + interval '3 hours');
    perform kt.afirma((kt.ses('s2')).precierre_cliente_en <= clock_timestamp(), '(E) la hora del precierre no queda en el futuro');
    raise exception 'deshacer_prueba';
  exception when raise_exception then
    if sqlerrm <> 'deshacer_prueba' then raise; end if;
  end;
  v := kuadra.precerrar_caja(kt.g('s2'), 34000, kt.id('pre', 2), now() - interval '10 minutes');
  perform kt.afirma(v ->> 'estado' = 'precerrada' and (v ->> 'efectivo_declarado')::bigint = 34000
                    and not v ? 'esperado' and not v ? 'diferencia', '(E) precierre ciego: la respuesta no revela el esperado');
  v2 := kuadra.precerrar_caja(kt.g('s2'), 99999, kt.id('pre', 2), now());
  perform kt.afirma(v2 = v, '(E) repetir el mismo precierre no cambia nada');
  perform kt.falla(format('select kuadra.precerrar_caja(%L, 1, %L)', kt.g('s2'), kt.id('pre', 3)), 'precierre', '(E) otro precierre distinto se rechaza');
  -- creado antes del precierre (sube tarde): entra
  perform kt.cobro(203, 's2', 2, 5000, null, '20 minutes');
  perform kt.gasto(10, 's2', 2, 1000, false, false, '20 minutes');
  perform kt.ok('(E) lo creado antes del precierre se acepta aunque suba despues');
  -- creado despues: no
  perform kt.falla('select kt.cobro(204, ''s2'', 2, 5000, null, ''1 minute'')', 'precierre', '(E) un cobro creado despues se rechaza');
  perform kt.falla('select kt.cobro(204, ''s2'', 2, 5000, ''negocio'', ''1 minute'')', 'precierre', '(E) tambien el digital');
  perform kt.falla('select kt.gasto(11, ''s2'', 2, 500, false, false, ''1 minute'')', 'precierre', '(E) un gasto despues se rechaza');
  perform kt.falla('select kt.mov(30, ''s2'', ''entrega_parcial'', 100, ''1 minute'')', 'precierre', '(E) una entrega despues se rechaza');
  perform kt.falla(format('insert into kuadra.pagos (org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo, monto) values (%L,%L,%L,%L,%L,%L,''efectivo'',100)',
      kt.id('org', 1), kt.id('cred', 2), kt.id('cli', 2), kt.id('ruta', 2), kt.id('user', 4), kt.g('s2')), 'precierre', '(E) sin hora del telefono cuenta como posterior');
  perform kt.falla(format('select kuadra.anular_pago(%L, ''x'')', kt.id('pago', 203)), 'no esta abierta', '(E) en precierre el cobrador no anula');
  perform kt.cobro(201, 's2', 2, 20000, null, '1 minute');
  perform kt.afirma(kt.n(format('select count(*) from kuadra.pagos where sesion_caja_id = %L', kt.g('s2'))) = 3,
                    '(E) reintentar un cobro ya guardado no falla ni duplica');
  perform kt.como(1);
  v := kuadra.resumen_caja(kt.g('s2'));
  perform kt.afirma((v ->> 'esperado')::bigint = 39000 and (v ->> 'declarado')::bigint = 34000,
                    '(E) el esperado se recalcula: 20.000 + 15.000 + 5.000 - 1.000 = 39.000');
  v := (select value from jsonb_array_elements(kuadra.panel_cajas(kt.id('org', 1)) -> 'rutas') where value ->> 'ruta_id' = kt.id('ruta', 2)::text);
  perform kt.afirma(v ->> 'estado' = 'precerrada' and (v ->> 'diferencia')::bigint = -5000, '(E) el panel compara lo declarado con lo esperado');
  perform kt.root();
  perform kt.falla(format('update kuadra.sesiones_caja set estado = ''abierta'' where id = %L', kt.g('s2')), 'no vuelve a abrirse', '(E) no se reabre');
end $$;

-- ---------------------------------------------------------------------------
-- (F) cierre: faltante, sobrante, cuadrada y firma antigua
-- ---------------------------------------------------------------------------
do $$
declare v jsonb; vv jsonb;
begin
  -- ruta 4: base 50.000 + 10.000 = 60.000
  perform kt.como(8);
  perform kt.cobro(401, 's4', 4, 10000);
  perform kt.como(1);
  perform kt.falla(format('select kuadra.cerrar_caja(%L, 58000)', kt.g('s4')), 'tratamiento', '(F) un faltante exige tratamiento');
  perform kt.falla(format('select kuadra.cerrar_caja(%L, 58000, ''otro'')', kt.g('s4')), 'tratamiento', '(F) tratamiento desconocido');
  perform kt.falla(format('select kuadra.cerrar_caja(%L, 58000, ''novedad_justificada'', ''  '')', kt.g('s4')), 'nota', '(F) la novedad exige nota');
  perform kt.falla(format('select kuadra.cerrar_caja(%L, -1)', kt.g('s4')), '>= 0', '(F) contado negativo');
  v := kuadra.cerrar_caja(kt.g('s4'), 58000, 'descuento_cobrador');
  perform kt.afirma((v ->> 'esperado')::bigint = 60000 and (v ->> 'diferencia')::bigint = -2000 and v ->> 'cargo_id' is not null,
                    '(F) faltante de 2.000 con descuento al cobrador');
  perform kt.afirma(kt.cargos(8) = 2000 and kt.n(format('select count(*) from kuadra.cuenta_cobrador where origen = ''faltante_arqueo'' and monto = 2000 and sesion_caja_id = %L and creado_por = %L', kt.g('s4'), kt.id('user', 1))) = 1,
                    '(F) genera el cargo en la cuenta del cobrador');
  perform kt.afirma((kt.ses('s4')).estado = 'cerrada' and (kt.ses('s4')).tratamiento_diferencia = 'descuento_cobrador'
                    and (kt.ses('s4')).cierre_terminos ->> 'efectivo' = '10000', '(F) la sesion guarda el tratamiento y los terminos');
  perform kt.falla(format('select kuadra.cerrar_caja(%L, 60000)', kt.g('s4')), 'ya esta cerrada', '(F) no se cierra dos veces');
  -- novedad justificada (ayer): no genera cargo
  v := kuadra.abrir_caja(kt.id('ruta', 4), 30000, kt.hoy() - 1);
  insert into kt.v values ('s4a', (v ->> 'sesion_id')::uuid);
  v := kuadra.cerrar_caja(kt.g('s4a'), 29000, 'novedad_justificada', 'Billete falso entregado al banco');
  perform kt.afirma(v ->> 'cargo_id' is null and kt.cargos(8) = 2000 and (kt.ses('s4a')).nota_cierre like 'Billete%',
                    '(F) novedad justificada: queda la nota y no se cobra');
  -- sobrante (antier)
  v := kuadra.abrir_caja(kt.id('ruta', 4), 30000, kt.hoy() - 2);
  insert into kt.v values ('s4b', (v ->> 'sesion_id')::uuid);
  perform kt.falla(format('select kuadra.cerrar_caja(%L, 31000)', kt.g('s4b')), 'sobrante', '(F) un sobrante exige nota');
  v := kuadra.cerrar_caja(kt.g('s4b'), 31000, null, 'Cliente no pidió la vuelta');
  perform kt.afirma((v ->> 'diferencia')::bigint = 1000 and v ->> 'tratamiento' = 'sobrante' and kt.cargos(8) = 2000,
                    '(F) sobrante registrado sin cargo ni abono');
  -- cuadrada
  v := kuadra.abrir_caja(kt.id('ruta', 4), 7000, kt.hoy() - 3);
  insert into kt.v values ('s4c', (v ->> 'sesion_id')::uuid);
  vv := kuadra.cerrar_caja(kt.g('s4c'), 7000, 'descuento_cobrador');
  perform kt.afirma((vv ->> 'diferencia')::bigint = 0 and vv ->> 'tratamiento' is null, '(F) caja cuadrada: sin tratamiento');
  -- firma antigua con faltante: descuento (conservador)
  v := kuadra.abrir_caja(kt.id('ruta', 4), 1000, kt.hoy() - 4);
  insert into kt.v values ('s4d', (v ->> 'sesion_id')::uuid);
  perform kt.afirma((select o_diferencia from kuadra.cerrar_sesion_caja(kt.g('s4d'), 400)) = -600 and kt.cargos(8) = 2600,
                    '(F) la firma antigua anota el faltante como descuento');
  -- el panel avisa de cajas de dias anteriores sin cerrar
  v := kuadra.abrir_caja(kt.id('ruta', 4), 0, kt.hoy() - 5);
  insert into kt.v values ('s4e', (v ->> 'sesion_id')::uuid);
  v := (select value from jsonb_array_elements(kuadra.panel_cajas(kt.id('org', 1)) -> 'rutas') where value ->> 'ruta_id' = kt.id('ruta', 4)::text);
  perform kt.afirma(jsonb_array_length(v -> 'anteriores_abiertas') = 1 and (v ->> 'diferencia')::bigint = -2000, '(F) panel: diferencia guardada y cajas anteriores abiertas');
  -- cierre desde precierre, por el supervisor de su ruta
  perform kt.como(5);
  v := kuadra.cerrar_caja(kt.g('s1'), 111000);
  perform kt.afirma((v ->> 'diferencia')::bigint = 0, '(F) el supervisor cierra su ruta cuadrada en 111.000');
  perform kt.falla(format('select kuadra.cerrar_caja(%L, 0)', kt.g('s2')), 'sin permiso', '(F) el supervisor no cierra rutas ajenas');
  perform kt.como(2);
  perform kt.falla(format('select kuadra.cerrar_caja(%L, 0)', kt.g('s2')), 'sin permiso', '(F) otra organizacion no cierra');
end $$;

-- ---------------------------------------------------------------------------
-- (G) congelamiento, pago mixto y rechazo posterior al cierre
--     Ruta 2: esperado 39.000 (20.000 + 5.000 efectivo, 15.000 digital a la cuenta del cobrador,
--     1.000 de gasto). Se anaden 8.000 digital al negocio y un mixto antes de cerrar.
-- ---------------------------------------------------------------------------
do $$
declare v jsonb; antes jsonb; t jsonb; saldo_antes bigint;
begin
  perform kt.como(4);
  perform kt.cobro(205, 's2', 2, 8000, 'negocio', '20 minutes');
  -- mixto: 3.000 en efectivo + 4.000 al negocio en la misma operacion
  perform kt.cobro(206, 's2', 2, 3000, null, '20 minutes');
  perform kt.cobro(207, 's2', 2, 4000, 'negocio', '20 minutes');
  perform kt.cobro(208, 's2', 2, 2000, 'cobrador', '20 minutes');
  perform kt.como(1);
  t := kuadra.resumen_caja(kt.g('s2')) -> 'terminos';
  perform kt.afirma((t ->> 'efectivo')::bigint = 28000 and (t ->> 'digital_cobrador')::bigint = 17000,
                    '(G) checklist: el digital al negocio queda excluido y el de la cuenta del cobrador se suma');
  saldo_antes := kt.saldo(2);
  perform kuadra.verificar_pago(kt.id('pago', 207), false, 'No ingresó al banco');
  perform kt.afirma(kuadra.resumen_caja(kt.g('s2')) -> 'terminos' = t and kt.saldo(2) = saldo_antes + 4000,
                    '(G) checklist: rechazar la parte digital del mixto no cambia la caja fisica y devuelve la deuda');
  -- cerrar: 28.000 + 17.000 - 1.000 = 44.000
  v := kuadra.cerrar_caja(kt.g('s2'), 44000);
  perform kt.afirma((v ->> 'diferencia')::bigint = 0, '(G) la ruta 2 cierra cuadrada en 44.000');
  antes := to_jsonb(kt.ses('s2'));

  -- nada entra ni cambia
  perform kt.como(4);
  perform kt.falla('select kt.cobro(210, ''s2'', 2, 100, null, ''40 minutes'')', 'cerrada', '(G) cerrada: no entran cobros, ni los de antes del precierre');
  perform kt.falla('select kt.gasto(20, ''s2'', 2, 100)', 'cerrada', '(G) ni gastos');
  perform kt.falla('select kt.mov(40, ''s2'', ''entrega_parcial'', 100)', 'cerrada', '(G) ni entregas');
  perform kt.cobro(201, 's2', 2, 20000);
  perform kt.gasto(10, 's2', 2, 1000);
  perform kt.ok('(G) el reintento de algo ya guardado no falla (ON CONFLICT lo ignora)');
  perform kt.falla(format('select kuadra.anular_pago(%L, ''x'')', kt.id('pago', 201)), 'no esta abierta', '(G) el cobrador no anula');
  v := kuadra.precerrar_caja(kt.g('s2'), 1, kt.id('pre', 2));
  perform kt.afirma(v ->> 'estado' = 'cerrada' and (v ->> 'esperado')::bigint = 44000, '(G) el reintento del precierre ya cerrado informa el resultado');
  perform kt.falla(format('select kuadra.precerrar_caja(%L, 1, %L)', kt.g('s2'), kt.id('pre', 4)), 'cerrada', '(G) no hay precierre nuevo');
  perform kt.como(1);
  perform kt.falla(format('select kuadra.anular_pago(%L, ''x'')', kt.id('pago', 201)), 'cerrada', '(G) el admin tampoco anula');
  perform kt.falla(format('select kt.mov(41, ''s2'', ''inyeccion'', 100)'), 'cerrada', '(G) ni inyecciones');
  perform kt.servicio();
  perform kt.falla(format('update kuadra.gastos set nota = ''x'' where id = %L', kt.id('gasto', 10)), 'inmutables', '(G) service_role no edita gastos');
  perform kt.falla(format('update kuadra.gastos set rechazado = true where id = %L', kt.id('gasto', 10)), 'cerrada', '(G) service_role no rechaza gastos cerrados');
  perform kt.falla(format('update kuadra.pagos set anulado_en = now(), anulado_por = %L, motivo_anulacion = ''x'' where id = %L',
                          kt.id('user', 1), kt.id('pago', 202)), 'cerrada', '(G) ni anula un digital pendiente');
  perform kt.falla(format('update kuadra.sesiones_caja set efectivo_contado = 1 where id = %L', kt.g('s2')), 'cerrada', '(G) la sesion cerrada no cambia');

  -- verificaciones permitidas
  perform kt.como(1);
  perform kuadra.verificar_pago(kt.id('pago', 205), false, 'No ingresó al banco');
  perform kt.afirma(kt.cargos(4) = 0, '(G) rechazar un digital al negocio tras el cierre no genera movimientos');
  v := (select value from jsonb_array_elements(kuadra.bandeja_verificacion(kt.id('org', 1))) where value -> 'pago' ->> 'id' = kt.id('pago', 202)::text);
  perform kt.afirma((select count(*) from jsonb_array_elements(v -> 'alertas') a
                      where a ->> 'codigo' = 'caja_cerrada' and a ->> 'texto' like '%reintegro al cobrador%'
                        and a ->> 'texto' not like '%ya no se puede%') = 1, '(G) la bandeja avisa del reintegro y ya no dice que no se puede resolver');
  perform kuadra.verificar_pago(kt.id('pago', 208), true);
  perform kt.afirma(kt.cargos(4) = 0 and to_jsonb(kt.ses('s2')) = antes, '(G) aprobar un digital del cobrador tras el cierre no cambia nada');
  -- rechazar el digital de 15.000 a la cuenta del cobrador
  saldo_antes := kt.saldo(2);
  v := kuadra.proponer_reintegro(kt.id('pago', 202));
  perform kt.afirma((v ->> 'aplica')::boolean and (v ->> 'reintegro')::bigint = 15000 and (v ->> 'faltante')::bigint = 0,
                    '(G) propone reintegrar 15.000: el cobrador los entrego al cerrar');
  perform kt.falla(format('select kuadra.verificar_pago(%L, false, ''x'')', kt.id('pago', 202)), 'Confirma el reintegro', '(G) sin confirmar no se rechaza');
  perform kt.falla(format('select kuadra.verificar_pago(%L, false, ''x'', 1)', kt.id('pago', 202)), 'cambi', '(G) un valor distinto al propuesto se rechaza');
  perform kuadra.verificar_pago(kt.id('pago', 202), false, 'Comprobante adulterado', 15000);
  perform kt.afirma(kt.saldo(2) = saldo_antes + 15000, '(G) el cliente vuelve a deber los 15.000');
  perform kt.afirma(kt.cargos(4) = -15000 and kt.n(format('select count(*) from kuadra.cuenta_cobrador where origen = ''reintegro_rechazo_post_cierre'' and tipo = ''abono'' and monto = 15000 and pago_id = %L and sesion_caja_id = %L and creado_por = %L',
                      kt.id('pago', 202), kt.g('s2'), kt.id('user', 1))) = 1, '(G) queda un abono de 15.000 a favor del cobrador');
  perform kt.afirma(to_jsonb(kt.ses('s2')) = antes, '(G) el arqueo cerrado no se modifica');
  t := kuadra.resumen_caja(kt.g('s2'));
  perform kt.afirma((t -> 'terminos' ->> 'digital_cobrador')::bigint = 17000 and (t ->> 'esperado')::bigint = 44000,
                    '(G) el resumen de una caja cerrada muestra lo que habia al cerrar');
  perform kt.falla(format('select kuadra.verificar_pago(%L, true)', kt.id('pago', 202)), 'pendiente de verificacion', '(G) la verificacion no se reabre');
  perform kt.como(5);
  perform kt.afirma(kt.n('select count(*) from kuadra.cuenta_cobrador where origen = ''reintegro_rechazo_post_cierre''') = 0, '(G) el supervisor no ve cuentas de rutas ajenas');
end $$;

-- ---------------------------------------------------------------------------
-- (H) cuenta del cobrador: permisos, abonos, condonaciones, solo se agregan filas
-- ---------------------------------------------------------------------------
do $$
declare v jsonb; q text;
begin
  q := 'select kuadra.registrar_abono_cobrador(%L::jsonb)';
  v := jsonb_build_object('id', kt.id('abono', 1), 'org_id', kt.id('org', 1), 'cobrador_id', kt.id('user', 4),
                          'origen', 'abono_cobrador', 'monto', 5000, 'motivo', 'Pagó en la oficina');
  perform kt.como(1);
  perform kuadra.registrar_abono_cobrador(v || jsonb_build_object('id', kt.id('abono', 3), 'origen', 'cargo_manual', 'monto', 30000, 'motivo', 'Anticipo entregado'));
  perform kt.afirma(kt.cargos(4) = 15000, '(H) cargo manual con motivo: 30.000 sobre 15.000 a favor deja 15.000 de deuda');
  perform kt.como(5);
  perform kt.falla(format(q, v || '{"origen":"cargo_manual"}'), 'sin permiso', '(H) el supervisor no hace cargos');
  perform kt.como(4);
  perform kt.falla(format(q, v), 'sin permiso', '(H) el cobrador no se abona');
  perform kt.afirma(kt.n('select saldo from kuadra.saldos_cobrador') = 15000 and kt.n('select count(*) from kuadra.cuenta_cobrador') = 2,
                    '(H) el cobrador ve solo su cuenta: debe 15.000');
  perform kt.falla(format('insert into kuadra.cuenta_cobrador (org_id, cobrador_id, tipo, origen, monto, motivo) values (%L,%L,''abono'',''condonacion'',1,''x'')',
                          kt.id('org', 1), kt.id('user', 4)), 'permission denied', '(H) sin insercion directa');
  perform kt.como(5);
  perform kt.falla(format(q, v), 'sin permiso', '(H) el supervisor no registra abonos');
  perform kt.como(2);
  perform kt.falla(format(q, v), 'sin permiso', '(H) otra organizacion no registra');
  perform kt.afirma(kt.n('select count(*) from kuadra.cuenta_cobrador') = 0 and kt.n('select count(*) from kuadra.saldos_cobrador') = 0, '(H) ni lee');
  perform kt.falla(format('select kuadra.cuentas_cobradores(%L)', kt.id('org', 1)), 'Sin permiso', '(H) ni consulta las cuentas');
  perform kt.como(6);
  perform kt.afirma(kt.n('select count(*) from kuadra.cuenta_cobrador') = 0, '(H) el bodeguero no lee');
  perform kt.anon();
  perform kt.falla('select * from kuadra.cuenta_cobrador', 'permission denied', '(H) anon no lee');
  perform kt.como(1);
  perform kt.falla(format(q, v || '{"motivo":" "}'), 'motivo', '(H) el motivo es obligatorio');
  perform kt.falla(format(q, v || '{"monto":15001}'), 'supera', '(H) no se abona mas de lo que debe');
  perform kt.falla(format(q, v || '{"origen":"faltante_arqueo"}'), 'origen', '(H) un faltante de arqueo no se crea a mano');
  perform kuadra.registrar_abono_cobrador(v);
  perform kuadra.registrar_abono_cobrador(v);
  perform kuadra.registrar_abono_cobrador(v || jsonb_build_object('id', kt.id('abono', 2), 'origen', 'condonacion', 'monto', 10000, 'motivo', 'Ya lo había puesto al cerrar'));
  perform kt.afirma(kt.cargos(4) = 0, '(H) abono + condonacion dejan el saldo en cero (reintento sin duplicar)');
  v := kuadra.cuentas_cobradores(kt.id('org', 1));
  perform kt.afirma(jsonb_array_length(v) = 2
                    and (select (x ->> 'saldo')::bigint = 2600 and jsonb_array_length(x -> 'movimientos') = 2
                           from jsonb_array_elements(v) x where x ->> 'cobrador_id' = kt.id('user', 8)::text),
                    '(H) cuentas por cobrador con saldo y movimientos');
  perform kt.como(4);
  perform kt.afirma(jsonb_array_length(kuadra.cuentas_cobradores(kt.id('org', 1))) = 1, '(H) el cobrador consulta solo la suya');
  perform kt.como(5);
  perform kt.afirma(kuadra.cuentas_cobradores(kt.id('org', 1)) = '[]', '(H) el supervisor sin cobradores con cargos ve la lista vacia');
  perform kt.root();
  perform kt.falla('delete from kuadra.cuenta_cobrador', 'Prohibido', '(H) DELETE prohibido');
  perform kt.falla('truncate kuadra.cuenta_cobrador', 'Prohibido', '(H) TRUNCATE prohibido');
  perform kt.falla('update kuadra.cuenta_cobrador set monto = 1', 'Prohibido', '(H) UPDATE prohibido');
  perform kt.servicio();
  perform kt.falla('delete from kuadra.cuenta_cobrador', 'Prohibido', '(H) service_role tampoco borra');
  perform kt.falla('delete from kuadra.sesiones_caja', 'Prohibido', '(H) ni las sesiones');
  perform kt.falla('delete from kuadra.movimientos_caja', 'Prohibido', '(H) ni los movimientos');
  perform kt.root();
  perform kt.afirma(kt.n('select count(*) from pg_trigger where tgrelid = ''kuadra.cuenta_cobrador''::regclass and tgname like ''zz_%'' and tgenabled = ''A''') = 4,
                    '(H) los triggers de la cuenta estan ENABLE ALWAYS');
  perform kt.afirma((select relrowsecurity and relforcerowsecurity from pg_class where oid = 'kuadra.cuenta_cobrador'::regclass), '(H) RLS habilitada y forzada');
end $$;

-- ---------------------------------------------------------------------------
-- (I) topes de gasto por ruta / persona / organizacion
-- ---------------------------------------------------------------------------
do $$
declare v jsonb;
begin
  perform kt.como(1);
  update kuadra.organizaciones set config = '{"tope_gasto_diario": 20000}' where id = kt.id('org', 1);
  v := kuadra.abrir_caja(kt.id('ruta', 1), 0, kt.hoy() - 1);
  insert into kt.v values ('t1', (v ->> 'sesion_id')::uuid);
  perform kt.como(3);
  perform kt.afirma((kuadra.descargar_ruta(kt.id('ruta', 1)) ->> 'tope_gasto')::bigint = 20000, '(I) tope de la organizacion');
  perform kt.como(1);
  update kuadra.rutas set tope_gasto_diario = 5000 where id = kt.id('ruta', 1);
  perform kt.como(3);
  perform kt.afirma((kuadra.descargar_ruta(kt.id('ruta', 1)) ->> 'tope_gasto')::bigint = 5000, '(I) el tope de la ruta manda');
  perform kt.gasto(30, 't1', 1, 4000);
  perform kt.falla('select kt.gasto(31, ''t1'', 1, 2000)', 'gastos_foto_chk', '(I) sobre el tope sin foto no entra');
  perform kt.gasto(31, 't1', 1, 2000, true);
  perform kt.afirma((select requiere_aprobacion from kuadra.gastos where id = kt.id('gasto', 31)), '(I) con foto entra y requiere aprobacion');
  perform kt.gasto(30, 't1', 1, 4000);
  perform kt.ok('(I) reintentar un gasto ya guardado no lo vuelve a sumar contra el tope');
  perform kt.como(2);
  perform kt.afirma(kuadra.tope_gasto_de(kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 3)) is null, '(I) otra organizacion no consulta topes');
  perform kt.root();
  perform kt.afirma(kuadra.verificar_cadena_auditoria(kt.id('org', 1)) and kuadra.verificar_cadena_auditoria(kt.id('org', 2)),
                    '(J) la cadena de auditoria sigue integra');
  perform kt.afirma(kt.n('select count(distinct accion) from kuadra.auditoria where accion in (''abrir_caja'', ''precerrar_caja'', ''confirmar_entrega'', ''rechazar_entrega'', ''cerrar_sesion_caja'')') = 5
                    and kt.n('select count(*) from kuadra.auditoria where tabla = ''cuenta_cobrador''') = 6, '(J) todo deja rastro de auditoria');
end $$;

-- ---------------------------------------------------------------------------
-- (K) rechazo con la caja cerrada: reintegro segun lo que el cobrador respondio al cierre.
--     Cada caja: base 0 y un pago de 10.000 a la cuenta del cobrador (esperado 10.000).
-- ---------------------------------------------------------------------------
create function kt.caja10(p_ses text, p_dia int, p_pago int, p_contado bigint, p_trat text, p_n int default 2,
                          p_pago2 int default null) returns void language plpgsql as $$
declare v jsonb;
begin
  perform kt.como(1);
  v := kuadra.abrir_caja(kt.id('ruta', p_n), 0, kt.hoy() - p_dia);
  insert into kt.v values (p_ses, (v ->> 'sesion_id')::uuid);
  perform kt.como(case p_n when 1 then 3 else 4 end);
  perform kt.cobro(p_pago, p_ses, p_n, 10000, 'cobrador');
  if p_pago2 is not null then perform kt.cobro(p_pago2, p_ses, p_n, 10000, 'cobrador'); end if;
  perform kt.como(1);
  perform kuadra.cerrar_caja(kt.g(p_ses), p_contado, p_trat, case when p_trat = 'novedad_justificada' then 'Justificado' end);
end $$;

do $$
declare v jsonb; antes jsonb; s0 bigint;
  q text := 'select kuadra.verificar_pago(%L, false, ''No ingresó'', %s)';
begin
  -- K1: entrego los 10.000 -> abono 10.000
  perform kt.caja10('k1', 11, 601, 10000, null);
  s0 := kt.cargos(4); antes := to_jsonb(kt.ses('k1'));
  perform kt.afirma((kuadra.proponer_reintegro(kt.id('pago', 601)) ->> 'reintegro')::bigint = 10000, '(K) entrego: propone 10.000');
  perform kuadra.verificar_pago(kt.id('pago', 601), false, 'No ingresó', 10000);
  perform kt.afirma(kt.cargos(4) = s0 - 10000 and to_jsonb(kt.ses('k1')) = antes, '(K) entrego: abono de 10.000 y arqueo intacto');

  -- K2: no entrego y se le desconto -> el abono cancela el cargo del faltante (neto 0)
  s0 := kt.cargos(4);
  perform kt.caja10('k2', 12, 602, 0, 'descuento_cobrador');
  perform kt.afirma(kt.cargos(4) = s0 + 10000, '(K) descontado: el cierre deja un cargo de 10.000');
  perform kuadra.verificar_pago(kt.id('pago', 602), false, 'No ingresó', 10000);
  perform kt.afirma(kt.cargos(4) = s0, '(K) descontado: abono de 10.000, saldo neto 0');

  -- K3: justificado completo -> sin movimiento
  s0 := kt.cargos(4);
  perform kt.caja10('k3', 13, 603, 0, 'novedad_justificada');
  v := kuadra.proponer_reintegro(kt.id('pago', 603));
  perform kt.afirma((v ->> 'reintegro')::bigint = 0 and (v ->> 'justificado')::bigint = 10000, '(K) justificado: propone 0');
  perform kt.falla(format(q, kt.id('pago', 603), 10000), 'cambi', '(K) justificado: no admite reintegro');
  perform kuadra.verificar_pago(kt.id('pago', 603), false, 'No ingresó');
  perform kt.afirma(kt.cargos(4) = s0 and kt.n(format('select count(*) from kuadra.cuenta_cobrador where pago_id = %L', kt.id('pago', 603))) = 0,
                    '(K) justificado: sin movimiento');

  -- K4: entrego 4.000 y 6.000 justificados -> abono 10.000 - 6.000 = 4.000
  s0 := kt.cargos(4);
  perform kt.caja10('k4', 14, 604, 4000, 'novedad_justificada');
  perform kt.afirma((kuadra.proponer_reintegro(kt.id('pago', 604)) ->> 'reintegro')::bigint = 4000, '(K) parcial justificado: propone 4.000');
  perform kuadra.verificar_pago(kt.id('pago', 604), false, 'No ingresó', 4000);
  perform kt.afirma(kt.cargos(4) = s0 - 4000, '(K) parcial justificado: abono de 4.000');

  -- K5: entrego 4.000 y 6.000 descontados -> cargo 6.000, abono 10.000: queda 4.000 a favor
  s0 := kt.cargos(4);
  perform kt.caja10('k5', 15, 605, 4000, 'descuento_cobrador');
  perform kuadra.verificar_pago(kt.id('pago', 605), false, 'No ingresó', 10000);
  perform kt.afirma(kt.cargos(4) = s0 - 4000, '(K) parcial descontado: neto 4.000 a favor');

  -- K6: dos pagos, faltante justificado de 10.000: se consume una sola vez
  s0 := kt.cargos(4);
  perform kt.caja10('k6', 16, 606, 10000, 'novedad_justificada', 2, 607);
  perform kuadra.verificar_pago(kt.id('pago', 606), false, 'No ingresó');
  perform kt.afirma((kuadra.proponer_reintegro(kt.id('pago', 607)) ->> 'reintegro')::bigint = 10000, '(K) el segundo rechazo ya no descuenta lo justificado');
  perform kuadra.verificar_pago(kt.id('pago', 607), false, 'No ingresó', 10000);
  perform kt.afirma(kt.cargos(4) = s0 - 10000, '(K) dos rechazos: reintegro total 10.000');

  -- K7: sin movimiento con motivo
  s0 := kt.cargos(4);
  perform kt.caja10('k7', 17, 608, 10000, null);
  perform kt.falla(format(q, kt.id('pago', 608), 0), 'motivo', '(K) sin movimiento exige motivo');
  perform kuadra.verificar_pago(kt.id('pago', 608), false, 'No ingresó', 0, 'El cobrador no puso el dinero');
  perform kt.afirma(kt.cargos(4) = s0 and kt.n(format('select count(*) from kuadra.auditoria where accion = ''rechazar_pago'' and fila_id = %L and datos ->> ''motivo_sin_reintegro'' = ''El cobrador no puso el dinero''', kt.id('pago', 608))) = 1,
                    '(K) sin movimiento queda auditado con su motivo');

  -- K8: el supervisor no confirma reintegros; otros roles no consultan la propuesta
  perform kt.caja10('k8', 18, 609, 10000, null, 1);
  perform kt.como(5);
  perform kt.afirma((kuadra.proponer_reintegro(kt.id('pago', 609)) ->> 'reintegro')::bigint = 10000, '(K) el supervisor ve la propuesta de su ruta');
  perform kt.falla(format(q, kt.id('pago', 609), 10000), 'administrador', '(K) el supervisor no confirma el reintegro');
  perform kt.como(3);
  perform kt.falla(format('select kuadra.proponer_reintegro(%L)', kt.id('pago', 609)), 'sin permiso', '(K) el cobrador no consulta la propuesta');
  perform kt.falla(format('select kuadra.reintegro_interno(%L)', kt.id('pago', 609)), 'permission denied', '(K) ni la funcion interna');
  perform kt.como(2);
  perform kt.falla(format('select kuadra.proponer_reintegro(%L)', kt.id('pago', 609)), 'sin permiso', '(K) otra organizacion tampoco');
  perform kt.root();
  perform kt.afirma(kt.n('select count(*) from kuadra.cuenta_cobrador where tipo = ''cargo'' and pago_id is not null') = 0,
                    '(K) ningun rechazo genera un cargo');
  perform kt.afirma(kuadra.verificar_cadena_auditoria(kt.id('org', 1)), '(K) la cadena de auditoria sigue integra');
end $$;

do $$
declare v_faltan text;
begin
  select string_agg(l, ',') into v_faltan
    from unnest(array['A','B','C','D','E','F','G','H','I','J','K']) l
   where not exists (select 1 from kt.log where nombre like '(' || l || ')%');
  if v_faltan is not null then
    raise exception 'FAIL - casos sin ningun ok: %', v_faltan;
  end if;
  raise notice 'RESUMEN: % comprobaciones ok en 11 casos (etapa 5)', (select count(*) from kt.log);
end $$;
