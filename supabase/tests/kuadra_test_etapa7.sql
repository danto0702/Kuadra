-- Pruebas de la etapa 7: indicadores, exportacion y estado de cuenta.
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
-- Datos. Usuarios: 1 admin A, 2 admin B, 3 cobrador A1, 4 cobrador A2, 5 supervisor A (ruta 1),
-- 6 bodeguero A, 7 supervisor A sin rutas. Rutas: 1 (A1) y 2 (A2) de la org A; 3 de la org B.
-- Clientes 1,2 (ruta 1), 3,5 (ruta 2), 4 (org B).
-- ---------------------------------------------------------------------------
create function kt.credito(p_n int, p_org int, p_ruta int, p_cli int, p_capital bigint, p_interes bigint,
                           p_inicio int, p_venc int[], p_estado text default 'activo', p_desde int default null)
returns void language plpgsql as $$
declare i int; v_total bigint := p_capital + p_interes; v_n int := array_length(p_venc, 1);
begin
  insert into kuadra.creditos (id, org_id, cliente_id, ruta_id, condiciones, capital, interes_total, total,
                               num_cuotas, fecha_inicio, estado, refinanciado_desde_id)
  values (kt.id('cred', p_n), kt.id('org', p_org), kt.id('cli', p_cli), kt.id('ruta', p_ruta),
          '{"modalidad":"tasa_fija_capital","frecuencia":"semanal","dias_gracia":0}', p_capital, p_interes,
          v_total, v_n, kt.d(p_inicio), p_estado::kuadra.estado_credito,
          case when p_desde is not null then kt.id('cred', p_desde) end);
  for i in 1..v_n loop
    insert into kuadra.cuotas (org_id, credito_id, numero, vencimiento, valor)
    values (kt.id('org', p_org), kt.id('cred', p_n), i, kt.d(p_venc[i]),
            case when i < v_n then v_total / v_n else v_total - (v_total / v_n) * (v_n - 1) end);
  end loop;
end $$;

-- p_ses null = pago de oficina; p_dia = dia del reloj del telefono.
create function kt.pago(p_n int, p_cred int, p_monto bigint, p_metodo text, p_ses int, p_dia int,
                        p_cuenta text default null) returns void language plpgsql as $$
declare c kuadra.creditos; s kuadra.sesiones_caja;
begin
  select * into c from kuadra.creditos where id = kt.id('cred', p_cred);
  select * into s from kuadra.sesiones_caja where id = kt.id('ses', p_ses);
  insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo,
                            cuenta_destino, monto, estado_verificacion, origen, client_created_at, synced_at)
  values (kt.id('pago', p_n), c.org_id, c.id, c.cliente_id, c.ruta_id, s.cobrador_id, s.id,
          p_metodo::kuadra.metodo_pago,
          case when p_metodo = 'digital' then coalesce(p_cuenta, 'negocio')::kuadra.cuenta_destino end,
          p_monto, case when p_metodo = 'digital' then 'por_verificar' else 'no_aplica' end::kuadra.estado_verificacion,
          case when p_ses is null then 'oficina' else 'campo' end::kuadra.origen_pago,
          kt.ts(p_dia), case when p_ses is null then now() else kt.ts(p_dia, '12:05') end);
end $$;

create function kt.sesion(p_n int, p_org int, p_ruta int, p_cob int, p_dia int, p_base bigint) returns void
language sql as $$
  insert into kuadra.sesiones_caja (id, org_id, ruta_id, cobrador_id, fecha, base_inicial)
  values (kt.id('ses', p_n), kt.id('org', p_org), kt.id('ruta', p_ruta), kt.id('user', p_cob), kt.d(p_dia), p_base)
$$;

create function kt.gasto(p_n int, p_ses int, p_monto bigint, p_requiere boolean default false) returns void
language sql as $$
  insert into kuadra.gastos (id, org_id, sesion_caja_id, ruta_id, cobrador_id, categoria, monto,
                             requiere_aprobacion, foto_recibo_path, client_created_at)
  select kt.id('gasto', p_n), s.org_id, s.id, s.ruta_id, s.cobrador_id, 'Transporte', p_monto, p_requiere,
         'x.webp', now()
    from kuadra.sesiones_caja s where s.id = kt.id('ses', p_ses)
$$;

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
                 (1, 6, 'bodeguero'), (1, 7, 'supervisor'), (2, 8, 'cobrador')) x(o, u, r);
  insert into kuadra.rutas (id, org_id, nombre, cobrador_id) values
    (kt.id('ruta', 1), kt.id('org', 1), 'Ruta 1', kt.id('user', 3)),
    (kt.id('ruta', 2), kt.id('org', 1), 'Ruta 2', kt.id('user', 4)),
    (kt.id('ruta', 3), kt.id('org', 2), 'Ruta B', kt.id('user', 8));
  insert into kuadra.ruta_supervisores (org_id, ruta_id, perfil_id) values (kt.id('org', 1), kt.id('ruta', 1), kt.id('user', 5));
  insert into kuadra.clientes (id, org_id, ruta_id, nombre, apodo, documento) values
    (kt.id('cli', 1), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 1', 'Tienda 1', '1001'),
    (kt.id('cli', 2), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 2', null, null),
    (kt.id('cli', 3), kt.id('org', 1), kt.id('ruta', 2), 'Cliente 3', null, null),
    (kt.id('cli', 4), kt.id('org', 2), kt.id('ruta', 3), 'Cliente B', null, null),
    (kt.id('cli', 5), kt.id('org', 1), kt.id('ruta', 2), 'Cliente 5', null, null);

  perform kt.credito(1, 1, 1, 1, 100000, 20000, -8, array[-3, -2, -1, 5]);
  perform kt.credito(2, 1, 1, 2, 200000, 40000, -6, array[1, 8]);
  perform kt.credito(3, 1, 1, 1, 50000, 5000, -40, array[-9]);
  perform kt.credito(4, 1, 2, 3, 30000, 3000, -50, array[-20]);
  perform kt.credito(5, 1, 2, 3, 70000, 10000, -60, array[-45]);
  perform kt.credito(6, 1, 2, 5, 90000, 9000, -12, array[-4, -1, 3]);
  perform kt.credito(7, 1, 2, 5, 100000, 10000, -1, array[10], 'activo', 6);
  perform kt.credito(8, 1, 1, 2, 999000, 1000, -2, array[-2], 'anulado');
  perform kt.credito(9, 2, 3, 4, 500000, 50000, -5, array[-2]);

  perform kt.sesion(1, 1, 1, 3, -3, 50000);
  perform kt.sesion(2, 1, 1, 3, -2, 0);
  perform kt.sesion(3, 1, 2, 4, -4, 0);
  perform kt.sesion(4, 1, 2, 4, -1, 10000);
  perform kt.sesion(5, 2, 3, 8, -1, 0);

  perform kt.pago(1, 1, 30000, 'efectivo', 1, -3);
  perform kt.pago(2, 1, 10000, 'digital', 2, -2);
  perform kt.pago(3, 3, 5000, 'digital', 2, -2);
  perform kt.pago(4, 3, 7000, 'efectivo', 2, -2);
  update kuadra.pagos set estado_verificacion = 'rechazado', motivo_rechazo = 'No llego',
         verificado_por = kt.id('user', 1), verificado_en = now() where id = kt.id('pago', 3);
  update kuadra.pagos set anulado_en = now(), anulado_por = kt.id('user', 1), motivo_anulacion = 'Error'
   where id = kt.id('pago', 4);
  perform kt.pago(5, 5, 1000, 'digital', 4, -1, 'cobrador');
  update kuadra.pagos set estado_verificacion = 'verificado', verificado_por = kt.id('user', 1), verificado_en = now()
   where id = kt.id('pago', 5);
  -- La jornada manda sobre el reloj: el telefono dice -2 pero la caja es de -4.
  perform kt.pago(6, 6, 33000, 'efectivo', 3, -2);
  insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, metodo, monto, estado_verificacion, origen, synced_at)
  values (kt.id('pago', 7), kt.id('org', 1), kt.id('cred', 6), kt.id('cli', 5), kt.id('ruta', 2), 'compensacion',
          66000, 'no_aplica', 'oficina', kt.ts(-1));
  update kuadra.creditos set estado = 'refinanciado' where id = kt.id('cred', 6);
  perform kt.pago(8, 9, 100000, 'efectivo', 5, -1);
  -- Sin jornada: manda least(reloj del telefono, sincronizacion).
  perform kt.pago(9, 4, 3000, 'efectivo', null, -6);
  perform kt.pago(10, 5, 2000, 'efectivo', null, -30);

  perform kt.gasto(1, 1, 5000);
  perform kt.gasto(2, 1, 2000, true);
  perform kt.gasto(3, 1, 3000, true);
  perform kt.gasto(4, 1, 4000, true);
  update kuadra.gastos set rechazado = true where id = kt.id('gasto', 3);
  update kuadra.gastos set aprobado_por = kt.id('user', 1), aprobado_en = now() where id = kt.id('gasto', 4);
  perform kt.gasto(5, 4, 1500);

  insert into kuadra.movimientos_caja (org_id, sesion_caja_id, ruta_id, tipo, monto)
  values (kt.id('org', 1), kt.id('ses', 1), kt.id('ruta', 1), 'inyeccion', 20000),
         (kt.id('org', 1), kt.id('ses', 1), kt.id('ruta', 1), 'entrega_parcial', 10000);
  update kuadra.sesiones_caja
     set estado = 'cerrada', efectivo_contado = 80000, efectivo_esperado = 81000, diferencia = -1000,
         tratamiento_diferencia = 'descuento_cobrador', nota_cierre = 'Falto un billete',
         cierre_terminos = kuadra.terminos_caja(id), cerrada_por = kt.id('user', 1), cerrada_en = now()
   where id = kt.id('ses', 1);
end $$;

create function kt.ind(p_org int default 1, p_desde int default -9, p_hasta int default 0, p_ruta int default null)
returns jsonb language sql as $$
  select kuadra.reporte_indicadores(kt.id('org', p_org), kt.d(p_desde), kt.d(p_hasta),
                                    case when p_ruta is not null then kt.id('ruta', p_ruta) end)
$$;
create function kt.exp(p_conjunto text, p_extra jsonb default '{}', p_org int default 1) returns jsonb
language sql as $$
  select kuadra.exportar_datos(jsonb_build_object('org_id', kt.id('org', p_org), 'conjunto', p_conjunto) || p_extra)
$$;
-- Recorre todas las paginas y devuelve las filas concatenadas.
create function kt.paginado(p_conjunto text, p_limite int) returns jsonb language plpgsql as $$
declare v jsonb; v_todo jsonb := '[]'; v_cur text; v_vueltas int := 0;
begin
  loop
    v := kt.exp(p_conjunto, jsonb_build_object('limite', p_limite, 'cursor', v_cur));
    if jsonb_array_length(v -> 'filas') > p_limite then raise exception 'FAIL - pagina mas grande que el limite'; end if;
    v_todo := v_todo || (v -> 'filas');
    v_cur := v ->> 'siguiente';
    exit when v_cur is null;
    v_vueltas := v_vueltas + 1;
    if v_vueltas > 100 then raise exception 'FAIL - la paginacion no termina'; end if;
  end loop;
  return v_todo;
end $$;
create function kt.fila(p_conjunto text, p_campo text, p_valor uuid) returns jsonb language sql as $$
  select e from jsonb_array_elements(kt.exp(p_conjunto) -> 'filas') e where e ->> p_campo = p_valor::text
$$;
create function kt.cta(p_cli int) returns jsonb language sql as $$ select kuadra.estado_cuenta(kt.id('cli', p_cli)) $$;
create function kt.auditadas() returns bigint language sql security definer as $$
  select count(*) from kuadra.auditoria where accion = 'exportar'
$$;

-- (A) indicadores: valores calculados a mano
do $$
declare v jsonb;
begin
  perform kt.como(1);
  v := kt.ind();
  perform kt.afirma(v ->> 'desde' = kt.d(-9)::text and v ->> 'hasta' = kt.d(0)::text and v ->> 'hoy' = kt.d(0)::text,
                    '(A) fechas del reporte');
  -- recaudado = 30000 + 10000 + 1000 + 33000 + 3000 (sin rechazado, anulado, compensacion ni fuera de rango)
  -- esperado = C1 90000 + C3 55000 + C6 33000 (solo antes de la compensacion); sin el anulado
  -- efectividad = floor(77000*10000/178000); intereses 5000+1666+125+3000+272
  perform kt.afirma(v -> 'periodo' = '{"recaudado":77000,"efectivo":66000,"digital":11000,"por_verificar":10000,
    "num_pagos":5,"esperado":178000,"efectividad_bp":4325,"intereses":10063,"gastos":10500,"resultado":-437,
    "colocado":400000,"creditos_nuevos":3}'::jsonb, '(A) periodo exacto: ' || (v -> 'periodo')::text);
  perform kt.afirma(v -> 'cartera' -> 'saldo' = '592000' and v -> 'cartera' -> 'saldo_capital' = '511313'
                    and v -> 'cartera' -> 'creditos' = '6' and v -> 'cartera' -> 'clientes' = '4',
                    '(A) cartera activa (capital proporcional con floor)');
  perform kt.afirma(v -> 'cartera' -> 'par' = '[{"dias":0,"capital":211313,"bp":4132},{"dias":7,"capital":144647,"bp":2828},
    {"dias":15,"capital":94647,"bp":1851},{"dias":30,"capital":67375,"bp":1317}]'::jsonb, '(A) PAR 0, 7, 15 y 30');
  perform kt.afirma(v -> 'cartera' -> 'aging' = '[{"rango":"al_dia","saldo":350000,"creditos":2},
    {"rango":"1_7","saldo":80000,"creditos":1},{"rango":"8_15","saldo":55000,"creditos":1},
    {"rango":"16_30","saldo":30000,"creditos":1},{"rango":"mas_30","saldo":77000,"creditos":1}]'::jsonb,
                    '(A) envejecimiento en los cinco rangos');
  perform kt.afirma(v -> 'serie' = (select jsonb_agg(jsonb_build_object('fecha', kt.d(x.d), 'recaudado', x.r, 'esperado', x.e) order by x.d)
      from (values (-9, 0, 55000), (-8, 0, 0), (-7, 0, 0), (-6, 3000, 0), (-5, 0, 0), (-4, 33000, 33000),
                   (-3, 30000, 30000), (-2, 10000, 30000), (-1, 1000, 30000), (0, 0, 0)) x(d, r, e)),
                    '(A) serie diaria sin huecos');
  perform kt.afirma((v -> 'rutas' -> 0) - 'ruta_id' = '{"nombre":"Ruta 1","cobrador":"Persona 3","recaudado":40000,
    "esperado":145000,"efectividad_bp":2758,"intereses":6666,"gastos":9000,"resultado":-2334,"saldo":375000,
    "saldo_mora":135000,"creditos":3}'::jsonb, '(A) ruta 1');
  perform kt.afirma((v -> 'rutas' -> 1) - 'ruta_id' = '{"nombre":"Ruta 2","cobrador":"Persona 4","recaudado":37000,
    "esperado":33000,"efectividad_bp":11212,"intereses":3397,"gastos":1500,"resultado":1897,"saldo":217000,
    "saldo_mora":107000,"creditos":3}'::jsonb, '(A) ruta 2 (efectividad mayor que 100 %)');
  perform kt.afirma(jsonb_array_length(v -> 'rutas') = 2 and not exists (
      select 1 from unnest(array['recaudado','esperado','intereses','gastos','resultado']) k
       where (select sum((r ->> k)::bigint) from jsonb_array_elements(v -> 'rutas') r) <> (v -> 'periodo' ->> k)::bigint)
    and (select sum((r ->> 'saldo')::bigint) from jsonb_array_elements(v -> 'rutas') r) = (v -> 'cartera' ->> 'saldo')::bigint
    and (select sum((r ->> 'creditos')::bigint) from jsonb_array_elements(v -> 'rutas') r) = (v -> 'cartera' ->> 'creditos')::bigint,
                    '(A) la suma de las rutas es igual a los totales');
  perform kt.afirma(kt.ind(1, -9, 0, 2) -> 'periodo' -> 'recaudado' = '37000'
                    and jsonb_array_length(kt.ind(1, -9, 0, 2) -> 'rutas') = 1
                    and kt.ind(1, -30, -30) -> 'periodo' -> 'recaudado' = '2000', '(A) filtro por ruta y por fecha');
  perform kt.afirma(kt.ind(1, -30, -30) -> 'cartera' = v -> 'cartera', '(A) la cartera es de hoy, no del periodo');
  v := kt.ind(1, -100, -99);
  perform kt.afirma(v -> 'periodo' -> 'efectividad_bp' = 'null' and v -> 'periodo' -> 'esperado' = '0'
                    and v -> 'rutas' -> 0 -> 'efectividad_bp' = 'null', '(A) division por cero da null');
  v := kt.ind(1, -1, 20);
  perform kt.afirma(jsonb_array_length(v -> 'serie') = 2 and v -> 'periodo' -> 'esperado' = '30000',
                    '(A) los dias futuros se cortan en hoy');
  v := kt.ind(1, 3, 9);
  perform kt.afirma(v -> 'serie' = '[]' and v -> 'periodo' -> 'esperado' = '0' and v -> 'periodo' -> 'efectividad_bp' = 'null',
                    '(A) un rango todo en el futuro da ceros');
end $$;

-- (B) rangos invalidos
do $$
begin
  perform kt.como(1);
  perform kt.afirma(kt.estado('select kt.ind(1, 0, -1)') = '22023' and kt.estado('select kt.ind(1, -366, 0)') = '22023',
                    '(B) rango invertido o de mas de 366 dias');
  perform kt.afirma(kt.estado('select kt.ind(1, -365, 0)') = 'ok' and kt.estado('select kt.ind(1, 0, 0)') = 'ok',
                    '(B) rangos de 366 dias y de 1 dia');
  perform kt.falla(format('select kuadra.reporte_indicadores(%L, null, %L)', kt.id('org', 1), kt.d(0)), 'rango', '(B) fechas obligatorias');
end $$;

-- (C) permisos y aislamiento
do $$
declare v jsonb; n int;
begin
  perform kt.como(2);
  v := kt.ind(2);
  perform kt.afirma(v -> 'periodo' -> 'recaudado' = '100000' and v -> 'periodo' -> 'esperado' = '550000'
                    and v -> 'cartera' -> 'saldo' = '450000' and jsonb_array_length(v -> 'rutas') = 1,
                    '(C) la organizacion B solo ve lo suyo');
  perform kt.afirma(jsonb_array_length(kt.exp('cartera', '{}', 2) -> 'filas') = 1
                    and jsonb_array_length(kt.exp('pagos', '{}', 2) -> 'filas') = 1
                    and jsonb_array_length(kt.exp('clientes', '{}', 2) -> 'filas') = 1, '(C) exportacion aislada');
  foreach n in array array[2, 3, 6] loop
    perform kt.como(n);
    perform kt.afirma(kt.estado('select kt.ind()') = '42501' and kt.estado($q$select kt.exp('cartera')$q$) = '42501',
                      '(C) usuario ' || n || ' no ve reportes ni exporta de la organizacion A');
  end loop;
  perform kt.como(1);
  perform kt.afirma(kt.estado('select kt.ind(1, -9, 0, 3)') = '42501'
                    and kt.estado(format('select kt.exp(%L, %L)', 'pagos', jsonb_build_object('ruta_id', kt.id('ruta', 3)))) = '42501',
                    '(C) ruta de otra organizacion: 42501');
  perform kt.como(5);
  v := kt.ind();
  perform kt.afirma(jsonb_array_length(v -> 'rutas') = 1 and v -> 'periodo' -> 'recaudado' = '40000'
                    and v -> 'periodo' -> 'gastos' = '9000' and v -> 'periodo' -> 'colocado' = '300000'
                    and v -> 'cartera' -> 'saldo' = '375000' and v -> 'cartera' -> 'clientes' = '2',
                    '(C) el supervisor solo ve su ruta en los indicadores');
  perform kt.afirma(kt.estado('select kt.ind(1, -9, 0, 2)') = '42501'
                    and kt.estado(format('select kt.exp(%L, %L)', 'pagos', jsonb_build_object('ruta_id', kt.id('ruta', 2)))) = '42501',
                    '(C) el supervisor no pide rutas ajenas');
  perform kt.afirma((select jsonb_object_agg(k, jsonb_array_length(kt.exp(k) -> 'filas'))
      from unnest(array['cartera','cuotas','clientes','pagos','gastos','cierres','movimientos_caja']) k)
    = '{"cartera":4,"cuotas":8,"clientes":2,"pagos":4,"gastos":4,"cierres":2,"movimientos_caja":2}'::jsonb,
                    '(C) el supervisor solo exporta su ruta');
  perform kt.afirma(not exists (
      select 1 from unnest(array['cartera','cuotas','clientes','pagos','gastos','cierres','movimientos_caja']) k,
             lateral jsonb_array_elements(kt.exp(k) -> 'filas') f
       where f ->> 'ruta' <> 'Ruta 1'), '(C) todas las filas del supervisor son de su ruta');
  perform kt.afirma(kt.cta(1) -> 'cliente' ->> 'nombre' = 'Cliente 1' and kt.estado('select kt.cta(3)') = '42501',
                    '(C) el supervisor solo ve estados de cuenta de su ruta');
  perform kt.como(7);
  v := kt.ind();
  perform kt.afirma(v -> 'rutas' = '[]' and v -> 'periodo' -> 'recaudado' = '0' and v -> 'periodo' -> 'efectividad_bp' = 'null'
                    and v -> 'cartera' -> 'saldo' = '0' and v -> 'cartera' -> 'par' -> 0 -> 'bp' = 'null'
                    and jsonb_array_length(v -> 'cartera' -> 'aging') = 5 and jsonb_array_length(v -> 'serie') = 10,
                    '(C) supervisor sin rutas: ceros');
  perform kt.afirma(not exists (
      select 1 from unnest(array['cartera','cuotas','clientes','pagos','gastos','cierres','movimientos_caja']) k
       where kt.exp(k) -> 'filas' <> '[]'::jsonb) and kt.estado('select kt.cta(1)') = '42501',
                    '(C) supervisor sin rutas: listas vacias');
  perform kt.como(3);
  perform kt.afirma(jsonb_array_length(kt.cta(1) -> 'creditos') = 2, '(C) el cobrador ve el estado de cuenta de su cliente');
  perform kt.afirma(kt.estado('select kt.cta(3)') = '42501' and kt.estado('select kt.cta(4)') = '42501',
                    '(C) el cobrador no ve clientes de otra ruta u organizacion');
  perform kt.como(6);
  perform kt.afirma(kt.estado('select kt.cta(1)') = '42501', '(C) el bodeguero no ve estados de cuenta');
  perform kt.como(2);
  perform kt.afirma(kt.estado('select kt.cta(1)') = '42501', '(C) otra organizacion no ve el estado de cuenta');
  perform kt.como(1);
  perform kt.afirma(kt.estado('select kt.cta(3)') = 'ok' and kt.estado('select kt.cta(99)') = '42501',
                    '(C) el admin ve cualquier cliente suyo; inexistente 42501');
  perform kt.falla(format('select kuadra.reporte_rutas(%L, null)', kt.id('org', 1)), 'permission denied', '(C) helper interno de rutas');
  perform kt.falla(format('select * from kuadra.reporte_saldos(%L, %L, %L)', kt.id('org', 1), '{}', kt.d(0)),
                   'permission denied', '(C) helper interno de saldos');
  perform kt.anon();
  perform kt.falla('select kt.ind()', 'permission denied', '(C) anon no ve indicadores');
  perform kt.falla($q$select kt.exp('cartera')$q$, 'permission denied', '(C) anon no exporta');
  perform kt.falla('select kt.cta(1)', 'permission denied', '(C) anon no ve estados de cuenta');
end $$;

-- (D) contenido de la exportacion
do $$
declare v jsonb; f jsonb;
begin
  perform kt.como(1);
  perform kt.afirma((select jsonb_object_agg(k, jsonb_array_length(kt.exp(k) -> 'filas'))
      from unnest(array['cartera','cuotas','clientes','pagos','gastos','cierres','movimientos_caja']) k)
    = '{"cartera":8,"cuotas":14,"clientes":4,"pagos":9,"gastos":5,"cierres":4,"movimientos_caja":2}'::jsonb,
                    '(D) filas de cada conjunto (todos los estados)');
  f := kt.fila('cartera', 'credito_id', kt.id('cred', 1));
  perform kt.afirma(f - 'credito_id' = jsonb_build_object('ruta', 'Ruta 1', 'cobrador', 'Persona 3', 'cliente', 'Cliente 1',
      'negocio', 'Tienda 1', 'documento', '1001', 'telefono', null, 'direccion', null, 'fecha_inicio', kt.d(-8),
      'frecuencia', 'semanal', 'estado', 'activo', 'capital', 100000, 'interes_total', 20000, 'total', 120000,
      'num_cuotas', 4, 'cuotas_pagadas', 1, 'pagado', 40000, 'saldo', 80000, 'saldo_capital', 66666, 'dias_mora', 2,
      'proxima_cuota', kt.d(-2), 'proxima_cuota_saldo', 20000), '(D) fila de cartera');
  perform kt.afirma((select bool_and(f2 -> 'saldo' = to_jsonb(s.saldo) and f2 -> 'dias_mora' = to_jsonb(s.dias_mora)
                        and f2 -> 'pagado' = to_jsonb(s.pagado))
      from jsonb_array_elements(kt.exp('cartera') -> 'filas') f2
      join kuadra.saldos_credito s on s.credito_id = (f2 ->> 'credito_id')::uuid), '(D) cartera coincide con saldos_credito');
  perform kt.afirma((select e - 'credito_id' from jsonb_array_elements(kt.exp('cuotas') -> 'filas') e
      where e ->> 'credito_id' = kt.id('cred', 1)::text and e ->> 'numero' = '2')
    = jsonb_build_object('cliente', 'Cliente 1', 'ruta', 'Ruta 1', 'numero', 2, 'vencimiento', kt.d(-2),
                         'valor', 30000, 'pagado', 10000, 'saldo', 20000, 'estado_credito', 'activo'), '(D) fila de cuotas');
  f := kt.fila('pagos', 'pago_id', kt.id('pago', 6));
  perform kt.afirma(f ->> 'fecha' = kt.d(-4)::text and f ->> 'hora' = '12:00' and f ->> 'estado' = 'vigente'
                    and f ->> 'origen' = 'campo', '(D) la fecha del pago es la de la jornada');
  perform kt.afirma(kt.fila('pagos', 'pago_id', kt.id('pago', 9)) ->> 'fecha' = kt.d(-6)::text,
                    '(D) sin jornada, el dia local del telefono');
  f := kt.fila('pagos', 'pago_id', kt.id('pago', 3));
  perform kt.afirma(f ->> 'estado' = 'rechazado' and f ->> 'motivo' = 'No llego'
                    and kt.fila('pagos', 'pago_id', kt.id('pago', 4)) ->> 'estado' = 'anulado'
                    and kt.fila('pagos', 'pago_id', kt.id('pago', 7)) ->> 'metodo' = 'compensacion',
                    '(D) anulados, rechazados y compensaciones aparecen');
  perform kt.afirma(jsonb_array_length(kt.exp('pagos', jsonb_build_object('desde', kt.d(-2), 'hasta', kt.d(-2))) -> 'filas') = 3
                    and jsonb_array_length(kt.exp('gastos', jsonb_build_object('desde', kt.d(-1))) -> 'filas') = 1
                    and jsonb_array_length(kt.exp('cierres', jsonb_build_object('hasta', kt.d(-3))) -> 'filas') = 2
                    and jsonb_array_length(kt.exp('movimientos_caja', jsonb_build_object('desde', kt.d(-2))) -> 'filas') = 0
                    and jsonb_array_length(kt.exp('cartera', jsonb_build_object('desde', kt.d(0))) -> 'filas') = 8,
                    '(D) desde y hasta solo filtran lo fechado');
  perform kt.afirma((select jsonb_object_agg(e ->> 'gasto_id', e ->> 'estado') from jsonb_array_elements(kt.exp('gastos') -> 'filas') e)
    = jsonb_build_object(kt.id('gasto', 1), 'aprobado', kt.id('gasto', 2), 'por_aprobar', kt.id('gasto', 3), 'rechazado',
                         kt.id('gasto', 4), 'aprobado', kt.id('gasto', 5), 'aprobado'), '(D) estados de gastos');
  f := kt.fila('cierres', 'sesion_id', kt.id('ses', 1));
  perform kt.afirma(f - 'sesion_id' - 'fecha' = '{"ruta":"Ruta 1","cobrador":"Persona 3","estado":"cerrada","base_inicial":50000,
    "inyecciones":20000,"efectivo":30000,"digital_cobrador":0,"desembolsos":0,"gastos":9000,"entregas":10000,
    "esperado":81000,"contado":80000,"diferencia":-1000,"resolucion":"descuento_cobrador","nota":"Falto un billete"}'::jsonb,
                    '(D) cierre cerrado');
  f := kt.fila('cierres', 'sesion_id', kt.id('ses', 4));
  perform kt.afirma(f ->> 'estado' = 'abierta' and f -> 'esperado' = '9500' and f -> 'contado' = 'null'
                    and f -> 'diferencia' = 'null', '(D) cierre abierto usa los terminos vivos');
end $$;

-- (E) paginacion, cursor y auditoria
do $$
declare k text; n bigint; v jsonb; v_cur text; v_cur2 text; v_malo text;
begin
  perform kt.como(1);
  foreach k in array array['cartera','cuotas','clientes','pagos','gastos','cierres','movimientos_caja'] loop
    n := kt.auditadas();
    v := kt.exp(k);
    perform kt.afirma(v ->> 'siguiente' is null and v ->> 'conjunto' = k and kt.auditadas() = n + 1,
                      '(E) ' || k || ': sin paginar, una sola auditoria');
    perform kt.afirma(kt.paginado(k, 1) = v -> 'filas' and kt.auditadas() = n + 2,
                      '(E) ' || k || ': limite 1 devuelve lo mismo y audita una vez');
    perform kt.afirma(kt.paginado(k, 2) = v -> 'filas' and kt.auditadas() = n + 3,
                      '(E) ' || k || ': limite 2 devuelve lo mismo y audita una vez');
  end loop;

  v_cur := kt.exp('pagos', '{"limite":1}') ->> 'siguiente';
  n := kt.auditadas();
  v_malo := translate(encode(convert_to(jsonb_build_object('a', 999999999,
              'k', convert_from(decode(v_cur, 'base64'), 'UTF8')::jsonb -> 'k')::text, 'UTF8'), 'base64'), E'\n', '');
  foreach v_cur2 in array array['basura', '', 'e30=', v_malo,
                                translate(encode(convert_to('{"a":"x","k":[1]}', 'UTF8'), 'base64'), E'\n', '')] loop
    perform kt.afirma(kt.estado(format('select kt.exp(%L, %L)', 'pagos', jsonb_build_object('cursor', v_cur2))) = '22023',
                      '(E) cursor invalido: ' || left(v_cur2, 12));
  end loop;
  perform kt.afirma(kt.estado(format('select kt.exp(%L, %L)', 'gastos', jsonb_build_object('cursor', v_cur))) = '22023'
                    and kt.estado(format('select kt.exp(%L, %L)', 'pagos', jsonb_build_object('cursor', v_cur, 'desde', kt.d(-1)))) = '22023',
                    '(E) el cursor no sirve para otro conjunto ni otros filtros');
  perform kt.como(5);
  perform kt.afirma(kt.estado(format('select kt.exp(%L, %L)', 'pagos', jsonb_build_object('cursor', v_cur))) = '22023',
                    '(E) el cursor no sirve a otra persona');
  perform kt.como(1);
  perform kt.afirma(kt.auditadas() = n, '(E) los rechazos no auditan');

  perform kt.afirma(kt.estado($q$select kt.exp('usuarios')$q$) = '22023'
                    and kt.estado($q$select kt.exp('pagos', '{"limite":0}')$q$) = '22023'
                    and kt.estado($q$select kt.exp('pagos', '{"limite":2001}')$q$) = '22023'
                    and kt.estado($q$select kt.exp('pagos', '{"limite":1.5}')$q$) = '22023'
                    and kt.estado($q$select kt.exp('pagos', '{"desde":"2026-02-30"}')$q$) = '22023'
                    and kt.estado($q$select kt.exp('pagos', '{"desde":"ayer"}')$q$) = '22023'
                    and kt.estado($q$select kt.exp('pagos', '{"desde":"2026-02-02","hasta":"2026-02-01"}')$q$) = '22023'
                    and kt.estado($q$select kuadra.exportar_datos('{"org_id":"x","conjunto":"pagos"}')$q$) = '22023'
                    and kt.estado($q$select kuadra.exportar_datos('[]')$q$) = '22023', '(E) entradas invalidas: 22023');

  perform kt.root();
  perform kt.afirma(kt.n($q$select count(*) from kuadra.auditoria where accion = 'exportar'
                              and (datos::text ~* 'Cliente [0-9B]|1001|Tienda' or actor is null or fila_id is not null)$q$) = 0,
                    '(E) la auditoria no copia datos exportados');
  perform kt.afirma((select datos from kuadra.auditoria where accion = 'exportar' and org_id = kt.id('org', 1)
                      order by secuencia desc limit 1) ->> 'conjunto' = 'pagos', '(E) la auditoria dice que se exporto');
  perform kt.afirma(kuadra.verificar_cadena_auditoria(kt.id('org', 1))
                    and kuadra.verificar_cadena_auditoria(kt.id('org', 2)), '(E) la cadena de auditoria sigue integra');
end $$;

-- (F) estado de cuenta y paz y salvo
do $$
declare v jsonb; c jsonb;
begin
  perform kt.como(1);
  v := kt.cta(1);
  perform kt.afirma(v -> 'org' = '{"nombre":"Org A","zona_horaria":"America/Bogota"}' and v ->> 'emitido_en' is not null
                    and v -> 'cliente' = jsonb_build_object('id', kt.id('cli', 1), 'nombre', 'Cliente 1', 'apodo', 'Tienda 1',
                                                            'documento', '1001', 'telefono', null), '(F) encabezado');
  c := v -> 'creditos' -> 0;
  perform kt.afirma(c ->> 'id' = kt.id('cred', 1)::text and v -> 'creditos' -> 1 ->> 'id' = kt.id('cred', 3)::text,
                    '(F) del mas nuevo al mas viejo');
  perform kt.afirma(c -> 'pagado' = '40000' and c -> 'saldo' = '80000' and c -> 'dias_mora' = '2'
                    and c -> 'paz_y_salvo' = 'false' and c -> 'pagado_en' = 'null'
                    and jsonb_array_length(c -> 'cuotas') = 4 and c -> 'cuotas' -> 1 -> 'saldo' = '20000'
                    and jsonb_array_length(c -> 'pagos') = 2 and c -> 'pagos' -> 0 ->> 'fecha' = kt.d(-3)::text,
                    '(F) credito con cuotas y pagos');
  c := v -> 'creditos' -> 1;
  perform kt.afirma(c -> 'saldo' = '55000' and jsonb_array_length(c -> 'pagos') = 2
                    and (select jsonb_agg(e ->> 'estado' order by e ->> 'estado') from jsonb_array_elements(c -> 'pagos') e)
                        = '["anulado","rechazado"]', '(F) anulados y rechazados se marcan y no suman');
  perform kt.afirma(jsonb_array_length(kt.cta(2) -> 'creditos') = 1, '(F) sin creditos anulados');
  v := kt.cta(5);
  perform kt.afirma(v -> 'creditos' -> 1 ->> 'estado' = 'refinanciado' and v -> 'creditos' -> 1 -> 'paz_y_salvo' = 'false',
                    '(F) un refinanciado no es paz y salvo');

  perform kt.root();
  insert into kuadra.clientes (id, org_id, ruta_id, nombre) values (kt.id('cli', 6), kt.id('org', 1), kt.id('ruta', 1), 'Cliente 6');
  perform kt.credito(10, 1, 1, 6, 10000, 1000, -5, array[-1]);
  perform kt.pago(11, 10, 6000, 'efectivo', 2, -2);
  perform kt.pago(12, 10, 5000, 'digital', null, -1);
  perform kt.como(1);
  c := kt.cta(6) -> 'creditos' -> 0;
  perform kt.afirma(c ->> 'estado' = 'pagado' and c -> 'saldo' = '0' and c -> 'paz_y_salvo' = 'false' and c -> 'pagado_en' = 'null',
                    '(F) con un pago por verificar no hay paz y salvo');
  perform kuadra.verificar_pago(kt.id('pago', 12), true);
  c := kt.cta(6) -> 'creditos' -> 0;
  perform kt.afirma(c -> 'paz_y_salvo' = 'true' and c ->> 'pagado_en' = kt.d(-1)::text,
                    '(F) verificado: paz y salvo con la fecha del ultimo pago');
end $$;

-- (G) nada fuera del schema kuadra
do $$
begin
  perform kt.afirma(kt.n($q$select count(*) from pg_class where relnamespace = 'public'::regnamespace$q$) = 0
                    and kt.n($q$select count(*) from pg_proc where pronamespace = 'public'::regnamespace$q$) = 0,
                    '(G) las migraciones no crean objetos en public');
  perform kt.afirma(kt.n($q$select count(*) from pg_proc where pronamespace = 'kuadra'::regnamespace
                              and proname in ('reporte_indicadores', 'exportar_datos', 'estado_cuenta', 'reporte_rutas', 'reporte_saldos')
                              and prosecdef and proconfig @> array['search_path=""']$q$) = 5,
                    '(G) SECURITY DEFINER con search_path vacio');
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
  raise notice 'RESUMEN: % comprobaciones ok en 7 casos (etapa 7)', (select count(*) from kt.log);
end $$;
