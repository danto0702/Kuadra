-- Kuadra de PascalIA - Etapa 7: indicadores, exportacion y estado de cuenta. Solo schema kuadra.
-- Idempotente. Contrato y definiciones: docs/REPORTES.md.
--
-- Todas las funciones son SECURITY DEFINER (saltan RLS): cada consulta filtra explicitamente por
-- org_id y por las rutas visibles de quien llama.
--  * Fecha de un pago = fecha de su jornada; si no tiene, dia local de least(client_created_at, synced_at).
--    Se escribe en linea (no en una funcion) para no penalizar consultas sobre miles de pagos.
--  * Pago vigente = sin anulado_en y con estado_verificacion distinto de 'rechazado'.
--  * Dinero: bigint; los productos se hacen en numeric con floor.
--  * jit = off en las tres funciones publicas: el costo estimado dispara la compilacion JIT, que
--    anadia unos 500 ms a consultas que tardan milisegundos (medido en estado_cuenta).

-- ---------------------------------------------------------------------------
-- 1. Indices
-- ---------------------------------------------------------------------------
create index if not exists pagos_compensacion_idx on kuadra.pagos (org_id, credito_id)
  where metodo = 'compensacion';
create index if not exists creditos_export_idx on kuadra.creditos (org_id, fecha_inicio, id);
create index if not exists clientes_export_idx on kuadra.clientes (org_id, creada_en, id);

-- ---------------------------------------------------------------------------
-- 2. Helpers internos (sin EXECUTE para la API)
-- ---------------------------------------------------------------------------
-- Rutas sobre las que puede reportar quien llama (admin: todas; supervisor: las suyas, quiza ninguna).
-- 42501 si no es admin/supervisor o si la ruta pedida no es visible.
create or replace function kuadra.reporte_rutas(p_org uuid, p_ruta uuid)
returns uuid[]
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_rol kuadra.rol_miembro;
begin
  if auth.uid() is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  v_rol := kuadra.rol_en(p_org);
  if v_rol is null or v_rol not in ('admin', 'supervisor') then
    raise exception 'Sin permiso para ver reportes de esta organizacion' using errcode = '42501';
  end if;
  if p_ruta is not null then
    if not exists (select 1 from kuadra.rutas r where r.org_id = p_org and r.id = p_ruta)
       or not kuadra.ruta_visible(p_org, p_ruta) then
      raise exception 'Ruta no disponible' using errcode = '42501';
    end if;
    return array[p_ruta];
  end if;
  return array(select r.id from kuadra.rutas r
                where r.org_id = p_org and kuadra.ruta_visible(p_org, r.id));
end
$$;

-- Saldos por credito calculados en bloque (mismas reglas que la vista saldos_credito).
-- p_creditos null = todos; p_estado null = cualquiera.
-- plpgsql con plan a la medida (una funcion SQL tendria siempre un plan generico).
create or replace function kuadra.reporte_saldos(
  p_org uuid, p_rutas uuid[], p_hoy date, p_creditos uuid[] default null,
  p_estado kuadra.estado_credito default null)
returns table (
  credito_id uuid, ruta_id uuid, cliente_id uuid, capital bigint, total bigint,
  pagado bigint, saldo bigint, saldo_capital bigint, cuotas_pagadas integer,
  proxima_cuota date, proxima_cuota_saldo bigint, dias_mora integer)
language plpgsql stable security definer set search_path = '' set plan_cache_mode = 'force_custom_plan'
as $$
#variable_conflict use_column
begin
  return query
  with cr as (
    select c.id, c.ruta_id, c.cliente_id, c.capital, c.total,
           case when (c.condiciones ->> 'dias_gracia') ~ '^[0-9]{1,4}$'
                then (c.condiciones ->> 'dias_gracia')::integer else 0 end as gracia
      from kuadra.creditos c
     where c.org_id = p_org and c.ruta_id = any (p_rutas)
       and (p_creditos is null or c.id = any (p_creditos))
       and (p_estado is null or c.estado = p_estado)),
  abonos as (
    select a.cuota_id, sum(a.monto) as pagado
      from kuadra.asignaciones_pago a
      join kuadra.pagos p on p.org_id = a.org_id and p.id = a.pago_id
     where a.org_id = p_org and a.revertida_en is null
       and a.credito_id in (select cr.id from cr)
       and p.anulado_en is null and p.estado_verificacion <> 'rechazado'
     group by a.cuota_id),
  cuo as (
    select q.credito_id, q.numero, q.vencimiento,
           coalesce(ab.pagado, 0) as pagado, q.valor - coalesce(ab.pagado, 0) as saldo
      from kuadra.cuotas q
      left join abonos ab on ab.cuota_id = q.id
     where q.org_id = p_org and q.credito_id in (select cr.id from cr)),
  ag as (
    select cuo.credito_id,
           sum(cuo.pagado)::bigint as pagado,
           sum(cuo.saldo)::bigint as saldo,
           (count(*) filter (where cuo.saldo <= 0))::integer as cuotas_pagadas,
           (array_agg(cuo.vencimiento order by cuo.vencimiento, cuo.numero) filter (where cuo.saldo > 0))[1] as prox,
           (array_agg(cuo.saldo order by cuo.vencimiento, cuo.numero) filter (where cuo.saldo > 0))[1]::bigint as prox_saldo
      from cuo
     group by cuo.credito_id)
  select cr.id, cr.ruta_id, cr.cliente_id, cr.capital, cr.total,
         coalesce(ag.pagado, 0), coalesce(ag.saldo, 0),
         floor(coalesce(ag.saldo, 0)::numeric * cr.capital / cr.total)::bigint,
         coalesce(ag.cuotas_pagadas, 0), ag.prox, ag.prox_saldo,
         case when ag.prox is null then 0 else greatest(0, (p_hoy - ag.prox) - cr.gracia) end
    from cr
    left join ag on ag.credito_id = cr.id;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Indicadores
-- ---------------------------------------------------------------------------
create or replace function kuadra.reporte_indicadores(p_org_id uuid, p_desde date, p_hasta date,
                                                      p_ruta_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' set jit = off
as $$
declare
  v_rutas uuid[];
  v_tz    text;
  v_hoy   date;
  v_fin   date;
  v_res   jsonb;
begin
  v_rutas := kuadra.reporte_rutas(p_org_id, p_ruta_id);
  if p_desde is null or p_hasta is null or not isfinite(p_desde) or not isfinite(p_hasta)
     or p_hasta < p_desde or p_hasta - p_desde > 365 then
    raise exception 'El rango de fechas debe tener entre 1 y 366 dias' using errcode = '22023';
  end if;
  select o.zona_horaria into v_tz from kuadra.organizaciones o where o.id = p_org_id;
  v_hoy := (now() at time zone v_tz)::date;
  v_fin := least(p_hasta, v_hoy);  -- los dias futuros no cuentan

  with rutas as (
    select r.id, r.nombre, pf.nombre as cobrador
      from kuadra.rutas r
      left join kuadra.perfiles pf on pf.id = r.cobrador_id
     where r.org_id = p_org_id and r.id = any (v_rutas)),
  pg as (
    select p.ruta_id, f.fecha, p.monto, p.metodo, p.estado_verificacion as verificacion,
           floor(p.monto::numeric * c.interes_total / c.total)::bigint as interes
      from kuadra.pagos p
      join kuadra.creditos c on c.org_id = p.org_id and c.id = p.credito_id
      left join kuadra.sesiones_caja s on s.org_id = p.org_id and s.id = p.sesion_caja_id
     cross join lateral (
       select coalesce(s.fecha, (least(p.client_created_at, p.synced_at) at time zone v_tz)::date) as fecha) f
     where p.org_id = p_org_id and p.ruta_id = any (v_rutas) and p.metodo <> 'compensacion'
       and p.anulado_en is null and p.estado_verificacion <> 'rechazado'
       and f.fecha between p_desde and v_fin),
  -- De un refinanciado solo cuentan las cuotas que vencian antes del dia de su compensacion.
  comp as (
    select p.credito_id,
           min(coalesce(s.fecha, (least(p.client_created_at, p.synced_at) at time zone v_tz)::date)) as fecha
      from kuadra.pagos p
      left join kuadra.sesiones_caja s on s.org_id = p.org_id and s.id = p.sesion_caja_id
     where p.org_id = p_org_id and p.metodo = 'compensacion'
       and p.anulado_en is null and p.estado_verificacion <> 'rechazado'
     group by p.credito_id),
  esp as (
    select c.ruta_id, q.vencimiento as fecha, sum(q.valor)::bigint as valor
      from kuadra.cuotas q
      join kuadra.creditos c on c.org_id = q.org_id and c.id = q.credito_id
      left join comp on comp.credito_id = c.id and c.estado = 'refinanciado'
     where q.org_id = p_org_id and q.vencimiento between p_desde and v_fin
       and c.ruta_id = any (v_rutas) and c.estado <> 'anulado'
       and (comp.fecha is null or q.vencimiento < comp.fecha)
     group by c.ruta_id, q.vencimiento),
  gas as (
    select g.ruta_id, sum(g.monto)::bigint as monto
      from kuadra.gastos g
      join kuadra.sesiones_caja s on s.org_id = g.org_id and s.id = g.sesion_caja_id
     where g.org_id = p_org_id and g.ruta_id = any (v_rutas) and s.fecha between p_desde and v_fin
       and not g.rechazado and (not g.requiere_aprobacion or g.aprobado_en is not null)
     group by g.ruta_id),
  col as (
    select sum(c.capital)::bigint as capital, count(*) as n
      from kuadra.creditos c
     where c.org_id = p_org_id and c.ruta_id = any (v_rutas) and c.estado <> 'anulado'
       and c.fecha_inicio between p_desde and v_fin),
  cart as materialized (
    select * from kuadra.reporte_saldos(p_org_id, v_rutas, v_hoy, null, 'activo')),
  pg_tot as (
    select coalesce(sum(monto), 0)::bigint as recaudado,
           coalesce(sum(monto) filter (where metodo = 'efectivo'), 0)::bigint as efectivo,
           coalesce(sum(monto) filter (where metodo = 'digital'), 0)::bigint as digital,
           coalesce(sum(monto) filter (where verificacion = 'por_verificar'), 0)::bigint as por_verificar,
           count(*) as num_pagos,
           coalesce(sum(interes), 0)::bigint as intereses
      from pg),
  per as (
    select t.*, (select coalesce(sum(valor), 0)::bigint from esp) as esperado,
           (select coalesce(sum(monto), 0)::bigint from gas) as gastos
      from pg_tot t),
  car_tot as (
    select coalesce(sum(saldo), 0)::bigint as saldo,
           coalesce(sum(saldo_capital), 0)::bigint as saldo_capital,
           count(*) as creditos, count(distinct cliente_id) as clientes
      from cart),
  pg_ruta as (
    select ruta_id, sum(monto)::bigint as recaudado, sum(interes)::bigint as intereses from pg group by ruta_id),
  esp_ruta as (
    select ruta_id, sum(valor)::bigint as esperado from esp group by ruta_id),
  car_ruta as (
    select ruta_id, sum(saldo)::bigint as saldo,
           coalesce(sum(saldo) filter (where dias_mora > 0), 0)::bigint as saldo_mora, count(*) as creditos
      from cart group by ruta_id),
  por_ruta as (
    select r.id, r.nombre, r.cobrador,
           coalesce(pr.recaudado, 0) as recaudado, coalesce(er.esperado, 0) as esperado,
           coalesce(pr.intereses, 0) as intereses, coalesce(gas.monto, 0) as gastos,
           coalesce(cr.saldo, 0) as saldo, coalesce(cr.saldo_mora, 0) as saldo_mora,
           coalesce(cr.creditos, 0) as creditos
      from rutas r
      left join pg_ruta pr on pr.ruta_id = r.id
      left join esp_ruta er on er.ruta_id = r.id
      left join gas on gas.ruta_id = r.id
      left join car_ruta cr on cr.ruta_id = r.id),
  serie as (
    select d.fecha, coalesce(pd.recaudado, 0) as recaudado, coalesce(ed.esperado, 0) as esperado
      from (select p_desde + i as fecha from generate_series(0, v_fin - p_desde) i) d
      left join (select fecha, sum(monto)::bigint as recaudado from pg group by fecha) pd on pd.fecha = d.fecha
      left join (select fecha, sum(valor)::bigint as esperado from esp group by fecha) ed on ed.fecha = d.fecha)
  select jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta, 'hoy', v_hoy,
    'periodo', (
      select jsonb_build_object(
        'recaudado', per.recaudado, 'efectivo', per.efectivo, 'digital', per.digital,
        'por_verificar', per.por_verificar, 'num_pagos', per.num_pagos,
        'esperado', per.esperado,
        'efectividad_bp', case when per.esperado > 0
                               then floor(per.recaudado::numeric * 10000 / per.esperado)::bigint end,
        'intereses', per.intereses, 'gastos', per.gastos, 'resultado', per.intereses - per.gastos,
        'colocado', coalesce(col.capital, 0), 'creditos_nuevos', col.n)
        from per, col),
    'cartera', (
      select jsonb_build_object(
        'saldo', t.saldo, 'saldo_capital', t.saldo_capital, 'creditos', t.creditos, 'clientes', t.clientes,
        'par', (select jsonb_agg(jsonb_build_object(
                  'dias', n.dias, 'capital', m.capital,
                  'bp', case when t.saldo_capital > 0
                             then floor(m.capital::numeric * 10000 / t.saldo_capital)::bigint end)
                  order by n.dias)
                  from (values (0), (7), (15), (30)) n(dias)
                 cross join lateral (
                   select coalesce(sum(c.saldo_capital), 0)::bigint as capital
                     from cart c where c.dias_mora > n.dias) m),
        'aging', (select jsonb_agg(jsonb_build_object('rango', g.rango, 'saldo', m.saldo, 'creditos', m.creditos)
                    order by g.desde)
                    from (values ('al_dia', 0, 0), ('1_7', 1, 7), ('8_15', 8, 15), ('16_30', 16, 30),
                                 ('mas_30', 31, 2147483647)) g(rango, desde, hasta)
                   cross join lateral (
                     select coalesce(sum(c.saldo), 0)::bigint as saldo, count(*) as creditos
                       from cart c where c.dias_mora between g.desde and g.hasta) m))
        from car_tot t),
    'serie', (select coalesce(jsonb_agg(jsonb_build_object(
                 'fecha', s.fecha, 'recaudado', s.recaudado, 'esperado', s.esperado) order by s.fecha), '[]'::jsonb)
                from serie s),
    'rutas', (select coalesce(jsonb_agg(jsonb_build_object(
                 'ruta_id', x.id, 'nombre', x.nombre, 'cobrador', x.cobrador,
                 'recaudado', x.recaudado, 'esperado', x.esperado,
                 'efectividad_bp', case when x.esperado > 0
                                        then floor(x.recaudado::numeric * 10000 / x.esperado)::bigint end,
                 'intereses', x.intereses, 'gastos', x.gastos, 'resultado', x.intereses - x.gastos,
                 'saldo', x.saldo, 'saldo_mora', x.saldo_mora, 'creditos', x.creditos)
                 order by x.nombre, x.id), '[]'::jsonb)
                from por_ruta x))
    into v_res;
  return v_res;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Exportacion
--    Cursor opaco = base64 de {"a": id del registro de auditoria, "k": clave de la ultima fila}.
--    El cursor solo sirve si ese registro es de la misma persona, organizacion, conjunto y filtros
--    (y de las ultimas 24 horas): no se puede fabricar uno para exportar sin dejar rastro.
-- ---------------------------------------------------------------------------
create or replace function kuadra.exportar_datos(p jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = '' set jit = off
as $$
declare
  c_uuid   constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  c_fecha  constant text := '^\d{4}-\d{2}-\d{2}$';
  v_org    uuid;
  v_ruta   uuid;
  v_rutas  uuid[];
  v_conj   text;
  v_desde  date;
  v_hasta  date;
  v_lim    integer := 1000;
  v_tz     text;
  v_hoy    date;
  v_filtro jsonb;
  v_cursor text;
  v_cur    jsonb;
  v_aud    bigint;
  v_k      jsonb;
  k_fecha  date;
  k_ts     timestamptz;
  k_id     uuid;
  k_num    integer;
  v_rows   jsonb;
  v_filas  jsonb;
  v_sig    text;
  v_ids    uuid[];
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'La solicitud debe ser un objeto JSON' using errcode = '22023';
  end if;
  if coalesce(p ->> 'org_id', '') !~* c_uuid
     or (p ->> 'ruta_id' is not null and p ->> 'ruta_id' !~* c_uuid) then
    raise exception 'Identificador de organizacion o ruta no valido' using errcode = '22023';
  end if;
  v_org := (p ->> 'org_id')::uuid;
  v_ruta := (p ->> 'ruta_id')::uuid;
  v_rutas := kuadra.reporte_rutas(v_org, v_ruta);

  v_conj := p ->> 'conjunto';
  if v_conj is null
     or v_conj not in ('cartera', 'cuotas', 'clientes', 'pagos', 'gastos', 'cierres', 'movimientos_caja') then
    raise exception 'El conjunto a exportar no es valido' using errcode = '22023';
  end if;
  if (p ->> 'desde' is not null and p ->> 'desde' !~ c_fecha)
     or (p ->> 'hasta' is not null and p ->> 'hasta' !~ c_fecha) then
    raise exception 'Las fechas deben tener el formato AAAA-MM-DD' using errcode = '22023';
  end if;
  begin
    v_desde := (p ->> 'desde')::date;
    v_hasta := (p ->> 'hasta')::date;
  exception when others then
    raise exception 'La fecha no es valida' using errcode = '22023';
  end;
  if v_desde > v_hasta then
    raise exception 'El rango de fechas no es valido' using errcode = '22023';
  end if;
  if p ->> 'limite' is not null then
    if p ->> 'limite' !~ '^[0-9]{1,4}$' or (p ->> 'limite')::integer not between 1 and 2000 then
      raise exception 'El limite debe estar entre 1 y 2000' using errcode = '22023';
    end if;
    v_lim := (p ->> 'limite')::integer;
  end if;

  v_filtro := jsonb_build_object('conjunto', v_conj, 'desde', v_desde, 'hasta', v_hasta, 'ruta_id', v_ruta);
  v_cursor := p ->> 'cursor';
  if v_cursor is not null then
    begin
      if length(v_cursor) > 1000 then
        raise exception 'largo';
      end if;
      v_cur := convert_from(decode(v_cursor, 'base64'), 'UTF8')::jsonb;
      v_aud := (v_cur ->> 'a')::bigint;
      v_k := v_cur -> 'k';
      if v_conj = 'cuotas' then
        k_id := (v_k ->> 0)::uuid;
        k_num := (v_k ->> 1)::integer;
      elsif v_conj = 'pagos' then
        k_fecha := (v_k ->> 0)::date;
        k_ts := (v_k ->> 1)::timestamptz;
        k_id := (v_k ->> 2)::uuid;
      elsif v_conj = 'clientes' then
        k_ts := (v_k ->> 0)::timestamptz;
        k_id := (v_k ->> 1)::uuid;
      else
        k_fecha := (v_k ->> 0)::date;
        k_id := (v_k ->> 1)::uuid;
      end if;
      if v_aud is null or k_id is null or (v_conj = 'cuotas' and k_num is null)
         or (v_conj in ('pagos', 'clientes') and k_ts is null)
         or (v_conj not in ('cuotas', 'clientes') and k_fecha is null) then
        raise exception 'incompleto';
      end if;
    exception when others then
      raise exception 'El cursor no es valido' using errcode = '22023';
    end;
    if not exists (select 1 from kuadra.auditoria a
                    where a.id = v_aud and a.org_id = v_org and a.actor = auth.uid() and a.accion = 'exportar'
                      and a.datos @> v_filtro and a.creado_en > now() - interval '24 hours') then
      raise exception 'El cursor no es valido' using errcode = '22023';
    end if;
  else
    insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
    values (v_org, auth.uid(), 'exportar', 'exportacion', null,
            v_filtro || jsonb_build_object('rol', kuadra.rol_en(v_org)))
    returning id into v_aud;
  end if;

  select o.zona_horaria into v_tz from kuadra.organizaciones o where o.id = v_org;
  v_hoy := (now() at time zone v_tz)::date;

  -- Cada rama deja en v_rows hasta v_lim + 1 elementos {k: clave, f: fila}, en orden.
  if v_conj = 'cartera' then
    v_ids := array(select c.id from kuadra.creditos c
                    where c.org_id = v_org and c.ruta_id = any (v_rutas)
                      and (v_cursor is null or (c.fecha_inicio, c.id) > (k_fecha, k_id))
                    order by c.fecha_inicio, c.id limit v_lim + 1);
    select jsonb_agg(jsonb_build_object(
             'k', jsonb_build_array(c.fecha_inicio, c.id),
             'f', jsonb_build_object(
               'credito_id', c.id, 'ruta', r.nombre, 'cobrador', pf.nombre, 'cliente', cl.nombre,
               'negocio', cl.apodo, 'documento', cl.documento, 'telefono', cl.telefono,
               'direccion', cl.direccion, 'fecha_inicio', c.fecha_inicio,
               'frecuencia', c.condiciones ->> 'frecuencia', 'estado', c.estado, 'capital', c.capital,
               'interes_total', c.interes_total, 'total', c.total, 'num_cuotas', c.num_cuotas,
               'cuotas_pagadas', s.cuotas_pagadas, 'pagado', s.pagado, 'saldo', s.saldo,
               'saldo_capital', s.saldo_capital, 'dias_mora', s.dias_mora,
               'proxima_cuota', s.proxima_cuota, 'proxima_cuota_saldo', s.proxima_cuota_saldo))
             order by c.fecha_inicio, c.id)
      into v_rows
      from kuadra.reporte_saldos(v_org, v_rutas, v_hoy, v_ids) s
      join kuadra.creditos c on c.org_id = v_org and c.id = s.credito_id
      join kuadra.clientes cl on cl.org_id = v_org and cl.id = c.cliente_id
      join kuadra.rutas r on r.org_id = v_org and r.id = c.ruta_id
      left join kuadra.perfiles pf on pf.id = r.cobrador_id;

  elsif v_conj = 'cuotas' then
    with pag as materialized (
      select q.id, q.credito_id, q.numero, q.vencimiento, q.valor, c.cliente_id, c.ruta_id,
             c.estado as estado_credito
        from kuadra.cuotas q
        join kuadra.creditos c on c.org_id = q.org_id and c.id = q.credito_id
       where q.org_id = v_org and c.ruta_id = any (v_rutas)
         and (v_cursor is null or (q.credito_id, q.numero) > (k_id, k_num))
       order by q.credito_id, q.numero limit v_lim + 1)
    select jsonb_agg(jsonb_build_object(
             'k', jsonb_build_array(q.credito_id, q.numero),
             'f', jsonb_build_object(
               'credito_id', q.credito_id, 'cliente', cl.nombre, 'ruta', r.nombre, 'numero', q.numero,
               'vencimiento', q.vencimiento, 'valor', q.valor, 'pagado', ab.pagado,
               'saldo', q.valor - ab.pagado, 'estado_credito', q.estado_credito))
             order by q.credito_id, q.numero)
      into v_rows
      from pag q
      join kuadra.clientes cl on cl.org_id = v_org and cl.id = q.cliente_id
      join kuadra.rutas r on r.org_id = v_org and r.id = q.ruta_id
     cross join lateral (
       select coalesce(sum(a.monto), 0)::bigint as pagado
         from kuadra.asignaciones_pago a
         join kuadra.pagos pg on pg.org_id = a.org_id and pg.id = a.pago_id
        where a.cuota_id = q.id and a.org_id = v_org and a.revertida_en is null
          and pg.anulado_en is null and pg.estado_verificacion <> 'rechazado') ab;

  elsif v_conj = 'clientes' then
    with pag as (
      select c.* from kuadra.clientes c
       where c.org_id = v_org and c.ruta_id = any (v_rutas)
         and (v_cursor is null or (c.creada_en, c.id) > (k_ts, k_id))
       order by c.creada_en, c.id limit v_lim + 1)
    select jsonb_agg(jsonb_build_object(
             'k', jsonb_build_array(c.creada_en, c.id),
             'f', jsonb_build_object(
               'cliente_id', c.id, 'ruta', r.nombre, 'nombre', c.nombre, 'negocio', c.apodo,
               'documento', c.documento, 'telefono', c.telefono, 'direccion', c.direccion,
               'lat', c.lat, 'lng', c.lng, 'creado_en', c.creada_en))
             order by c.creada_en, c.id)
      into v_rows
      from pag c
      join kuadra.rutas r on r.org_id = v_org and r.id = c.ruta_id;

  elsif v_conj = 'pagos' then
    with base as (
      select p.*, coalesce(least(p.client_created_at, p.synced_at), 'epoch'::timestamptz) as ts, s.fecha as jornada
        from kuadra.pagos p
        left join kuadra.sesiones_caja s on s.org_id = p.org_id and s.id = p.sesion_caja_id
       where p.org_id = v_org and p.ruta_id = any (v_rutas)),
    fechados as (
      select b.*, coalesce(b.jornada, (b.ts at time zone v_tz)::date) as fecha from base b),
    pag as (
      select * from fechados x
       where (v_desde is null or x.fecha >= v_desde) and (v_hasta is null or x.fecha <= v_hasta)
         and (v_cursor is null or (x.fecha, x.ts, x.id) > (k_fecha, k_ts, k_id))
       order by x.fecha, x.ts, x.id limit v_lim + 1)
    select jsonb_agg(jsonb_build_object(
             'k', jsonb_build_array(x.fecha, x.ts, x.id),
             'f', jsonb_build_object(
               'pago_id', x.id, 'fecha', x.fecha, 'hora', to_char(x.ts at time zone v_tz, 'HH24:MI'),
               'ruta', r.nombre, 'cobrador', pf.nombre, 'cliente', cl.nombre, 'credito_id', x.credito_id,
               'metodo', x.metodo, 'cuenta_destino', x.cuenta_destino, 'banco', x.banco,
               'referencia', x.referencia, 'monto', x.monto, 'verificacion', x.estado_verificacion,
               'estado', case when x.anulado_en is not null then 'anulado'
                              when x.estado_verificacion = 'rechazado' then 'rechazado'
                              else 'vigente' end,
               'motivo', coalesce(x.motivo_anulacion, x.motivo_rechazo), 'origen', x.origen))
             order by x.fecha, x.ts, x.id)
      into v_rows
      from pag x
      join kuadra.clientes cl on cl.org_id = v_org and cl.id = x.cliente_id
      join kuadra.rutas r on r.org_id = v_org and r.id = x.ruta_id
      left join kuadra.perfiles pf on pf.id = x.cobrador_id;

  elsif v_conj = 'gastos' then
    with pag as (
      select g.*, s.fecha
        from kuadra.gastos g
        join kuadra.sesiones_caja s on s.org_id = g.org_id and s.id = g.sesion_caja_id
       where g.org_id = v_org and g.ruta_id = any (v_rutas)
         and (v_desde is null or s.fecha >= v_desde) and (v_hasta is null or s.fecha <= v_hasta)
         and (v_cursor is null or (s.fecha, g.id) > (k_fecha, k_id))
       order by s.fecha, g.id limit v_lim + 1)
    select jsonb_agg(jsonb_build_object(
             'k', jsonb_build_array(x.fecha, x.id),
             'f', jsonb_build_object(
               'gasto_id', x.id, 'fecha', x.fecha, 'ruta', r.nombre, 'cobrador', pf.nombre,
               'categoria', x.categoria, 'monto', x.monto, 'nota', x.nota,
               'estado', case when x.rechazado then 'rechazado'
                              when x.requiere_aprobacion and x.aprobado_en is null then 'por_aprobar'
                              else 'aprobado' end))
             order by x.fecha, x.id)
      into v_rows
      from pag x
      join kuadra.rutas r on r.org_id = v_org and r.id = x.ruta_id
      left join kuadra.perfiles pf on pf.id = x.cobrador_id;

  elsif v_conj = 'cierres' then
    -- Solo llegan admin y supervisor, que ya ven el esperado (el arqueo ciego es para el cobrador).
    with pag as (
      select s.* from kuadra.sesiones_caja s
       where s.org_id = v_org and s.ruta_id = any (v_rutas)
         and (v_desde is null or s.fecha >= v_desde) and (v_hasta is null or s.fecha <= v_hasta)
         and (v_cursor is null or (s.fecha, s.id) > (k_fecha, k_id))
       order by s.fecha, s.id limit v_lim + 1)
    select jsonb_agg(jsonb_build_object(
             'k', jsonb_build_array(x.fecha, x.id),
             'f', jsonb_build_object(
               'sesion_id', x.id, 'fecha', x.fecha, 'ruta', r.nombre, 'cobrador', pf.nombre, 'estado', x.estado,
               'base_inicial', x.base_inicial,
               'inyecciones', (t.j ->> 'inyecciones')::bigint,
               'efectivo', (t.j ->> 'efectivo')::bigint,
               'digital_cobrador', (t.j ->> 'digital_cobrador')::bigint,
               'desembolsos', (t.j ->> 'desembolsos')::bigint,
               'gastos', (t.j ->> 'gastos_aprobados')::bigint,
               'entregas', (t.j ->> 'entregas_parciales')::bigint,
               'esperado', case when x.estado = 'cerrada' then x.efectivo_esperado
                                else (t.j ->> 'esperado')::bigint end,
               'contado', x.efectivo_contado, 'diferencia', x.diferencia,
               'resolucion', x.tratamiento_diferencia, 'nota', x.nota_cierre))
             order by x.fecha, x.id)
      into v_rows
      from pag x
      join kuadra.rutas r on r.org_id = v_org and r.id = x.ruta_id
      left join kuadra.perfiles pf on pf.id = x.cobrador_id
     cross join lateral (
       select case when x.estado = 'cerrada' and x.cierre_terminos is not null then x.cierre_terminos
                   else kuadra.terminos_caja(x.id) end as j) t;

  else  -- movimientos_caja
    with pag as (
      select m.*, s.fecha, s.cobrador_id
        from kuadra.movimientos_caja m
        join kuadra.sesiones_caja s on s.org_id = m.org_id and s.id = m.sesion_caja_id
       where m.org_id = v_org and m.ruta_id = any (v_rutas)
         and (v_desde is null or s.fecha >= v_desde) and (v_hasta is null or s.fecha <= v_hasta)
         and (v_cursor is null or (s.fecha, m.id) > (k_fecha, k_id))
       order by s.fecha, m.id limit v_lim + 1)
    select jsonb_agg(jsonb_build_object(
             'k', jsonb_build_array(x.fecha, x.id),
             'f', jsonb_build_object(
               'movimiento_id', x.id, 'fecha', x.fecha, 'ruta', r.nombre, 'cobrador', pf.nombre,
               'tipo', x.tipo, 'monto', x.monto, 'estado', x.estado_confirmacion, 'nota', x.nota))
             order by x.fecha, x.id)
      into v_rows
      from pag x
      join kuadra.rutas r on r.org_id = v_org and r.id = x.ruta_id
      left join kuadra.perfiles pf on pf.id = x.cobrador_id;
  end if;

  v_rows := coalesce(v_rows, '[]'::jsonb);
  select coalesce(jsonb_agg(e.value -> 'f' order by e.n), '[]'::jsonb) into v_filas
    from jsonb_array_elements(v_rows) with ordinality e(value, n)
   where e.n <= v_lim;
  if jsonb_array_length(v_rows) > v_lim then
    v_sig := translate(encode(convert_to(
               jsonb_build_object('a', v_aud, 'k', v_rows -> (v_lim - 1) -> 'k')::text, 'UTF8'), 'base64'),
             E'\n', '');
  end if;
  return jsonb_build_object('conjunto', v_conj, 'filas', v_filas, 'siguiente', v_sig);
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Estado de cuenta de un cliente
-- ---------------------------------------------------------------------------
create or replace function kuadra.estado_cuenta(p_cliente_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' set jit = off
as $$
declare
  v_cli   kuadra.clientes%rowtype;
  v_org   kuadra.organizaciones%rowtype;
  v_rol   kuadra.rol_miembro;
  v_rutas uuid[];
  v_ids   uuid[];
  v_cred  jsonb;
begin
  if auth.uid() is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  select * into v_cli from kuadra.clientes c where c.id = p_cliente_id;
  v_rol := kuadra.rol_en(v_cli.org_id);
  if v_cli.id is null or v_rol is null or v_rol not in ('admin', 'supervisor', 'cobrador')
     or not kuadra.ruta_visible(v_cli.org_id, v_cli.ruta_id) then
    raise exception 'Cliente no disponible' using errcode = '42501';
  end if;
  select * into v_org from kuadra.organizaciones o where o.id = v_cli.org_id;
  v_rutas := array(select r.id from kuadra.rutas r
                    where r.org_id = v_org.id and kuadra.ruta_visible(v_org.id, r.id));
  v_ids := array(select c.id from kuadra.creditos c
                  where c.org_id = v_org.id and c.cliente_id = v_cli.id and c.ruta_id = any (v_rutas)
                    and c.estado <> 'anulado');

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'fecha_inicio', c.fecha_inicio, 'estado', c.estado, 'capital', c.capital,
           'interes_total', c.interes_total, 'total', c.total, 'pagado', s.pagado, 'saldo', s.saldo,
           'dias_mora', s.dias_mora, 'paz_y_salvo', z.ok,
           'pagado_en', case when z.ok then pg.ultimo end,
           'cuotas', (select coalesce(jsonb_agg(jsonb_build_object(
                          'numero', q.numero, 'vencimiento', q.vencimiento, 'valor', q.valor,
                          'pagado', ab.pagado, 'saldo', q.valor - ab.pagado) order by q.numero), '[]'::jsonb)
                        from kuadra.cuotas q
                       cross join lateral (
                         select coalesce(sum(a.monto), 0)::bigint as pagado
                           from kuadra.asignaciones_pago a
                           join kuadra.pagos p on p.org_id = a.org_id and p.id = a.pago_id
                          where a.org_id = v_org.id and a.cuota_id = q.id and a.revertida_en is null
                            and p.anulado_en is null and p.estado_verificacion <> 'rechazado') ab
                       where q.org_id = v_org.id and q.credito_id = c.id),
           'pagos', pg.lista)
           order by c.fecha_inicio desc, c.creada_en desc, c.id desc), '[]'::jsonb)
    into v_cred
    from kuadra.reporte_saldos(v_org.id, v_rutas, (now() at time zone v_org.zona_horaria)::date, v_ids) s
    join kuadra.creditos c on c.org_id = v_org.id and c.id = s.credito_id
   cross join lateral (
     select coalesce(jsonb_agg(jsonb_build_object(
              'id', p.id, 'fecha', f.fecha, 'metodo', p.metodo, 'banco', p.banco, 'referencia', p.referencia,
              'monto', p.monto, 'verificacion', p.estado_verificacion,
              'estado', case when p.anulado_en is not null then 'anulado'
                             when p.estado_verificacion = 'rechazado' then 'rechazado'
                             else 'vigente' end)
              order by f.fecha, least(p.client_created_at, p.synced_at), p.id), '[]'::jsonb) as lista,
            max(f.fecha) filter (where p.anulado_en is null and p.estado_verificacion <> 'rechazado') as ultimo,
            coalesce(bool_or(p.anulado_en is null and p.estado_verificacion = 'por_verificar'), false) as pendiente
       from kuadra.pagos p
       left join kuadra.sesiones_caja se on se.org_id = p.org_id and se.id = p.sesion_caja_id
      cross join lateral (
        select coalesce(se.fecha, (least(p.client_created_at, p.synced_at) at time zone v_org.zona_horaria)::date)
                 as fecha) f
      where p.org_id = v_org.id and p.credito_id = c.id) pg
   cross join lateral (
     select c.estado = 'pagado' and s.saldo = 0 and not pg.pendiente as ok) z;

  return jsonb_build_object(
    'org', jsonb_build_object('nombre', v_org.nombre, 'zona_horaria', v_org.zona_horaria),
    'emitido_en', now(),
    'cliente', jsonb_build_object('id', v_cli.id, 'nombre', v_cli.nombre, 'apodo', v_cli.apodo,
                                  'documento', v_cli.documento, 'telefono', v_cli.telefono),
    'creditos', v_cred);
end
$$;

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
revoke all on function
  kuadra.reporte_rutas(uuid, uuid),
  kuadra.reporte_saldos(uuid, uuid[], date, uuid[], kuadra.estado_credito),
  kuadra.reporte_indicadores(uuid, date, date, uuid), kuadra.exportar_datos(jsonb), kuadra.estado_cuenta(uuid)
  from public, anon, authenticated;
grant execute on function
  kuadra.reporte_indicadores(uuid, date, date, uuid), kuadra.exportar_datos(jsonb), kuadra.estado_cuenta(uuid)
  to authenticated;
