-- Kuadra de PascalIA - Etapa 4 / migracion 700: bandeja de verificacion, comprobantes en Storage,
-- registro de pagos desde oficina y novedades de ruta. Idempotente.
--
-- Decisiones:
--  * Comprobantes: NO se agrega columna ni tabla. La ruta del archivo es determinista
--    (<org_id>/pagos/<pago_id>.webp) y la existencia real la da storage.objects. Asi no se toca la
--    inmutabilidad de kuadra.pagos ni el bloqueo de sesion cerrada: la foto puede subir despues
--    (fase 2). La columna previa pagos.comprobante_path solo indica "este pago se registro con foto".
--  * Pagos de oficina: sesion_caja_id queda NULL (lo permite pagos_campo_chk). No se crea una
--    "sesion de oficina": sesiones_ruta_fecha_uq admite una sola sesion por ruta y dia, chocaria
--    con la del cobrador, y ese dinero no hace parte de su arqueo.
--
-- El rechazo (kuadra.verificar_pago, migracion 200) no se modifica: las pruebas de la etapa 4
-- confirman que restaura el saldo exacto y recalcula sobrantes.

-- ---------------------------------------------------------------------------
-- Referencias parecidas: solo digitos, sin ceros a la izquierda; "distancia pequena" por
-- vecindario de borrados (dos claves a un cambio, alta o baja comparten alguna variante).
-- Se usan en un indice: deben ser IMMUTABLE y ejecutables por quien inserta pagos.
-- ---------------------------------------------------------------------------
-- En plpgsql (no sql): conserva el plan entre filas y es varias veces mas rapida.
create or replace function kuadra.clave_referencia(p_referencia text)
returns text
language plpgsql immutable parallel safe set search_path = ''
as $$
begin
  return nullif(left(ltrim(regexp_replace(coalesce(p_referencia, ''), '[^0-9]', '', 'g'), '0'), 40), '');
end
$$;

create or replace function kuadra.variantes_referencia(p_referencia text)
returns text[]
language plpgsql immutable parallel safe set search_path = ''
-- Costo alto a proposito: asi el planificador usa el indice GIN en vez de calcularla fila por fila.
cost 1000
as $$
declare
  c text := kuadra.clave_referencia(p_referencia);
  v text[];
begin
  if c is null then
    return array[]::text[];
  end if;
  v := array[c];
  if length(c) >= 6 then
    for i in 1..length(c) loop
      v := v || (substr(c, 1, i - 1) || substr(c, i + 1));
    end loop;
  end if;
  return v;
end
$$;

create index if not exists pagos_ref_variantes_idx on kuadra.pagos
  using gin (kuadra.variantes_referencia(referencia)) where referencia is not null;
create index if not exists pagos_digital_cobrador_idx on kuadra.pagos
  (org_id, cobrador_id, (coalesce(client_created_at, synced_at))) where metodo = 'digital';

create or replace function kuadra.pesos_txt(p_monto bigint)
returns text
language sql immutable set search_path = ''
as $$
  select '$ ' || replace(to_char(p_monto, 'FM999,999,999,999,990'), ',', '.')
$$;

-- ---------------------------------------------------------------------------
-- Bandeja de verificacion (admin / supervisor segun ruta_visible), del mas antiguo al mas nuevo.
-- p_despues = synced_at del ultimo recibido. Los empates con el ultimo van en la misma pagina.
-- ---------------------------------------------------------------------------
create or replace function kuadra.bandeja_verificacion(
  p_org_id uuid, p_limite int default 50, p_despues timestamptz default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
-- Sin JIT: compilar la consulta cuesta mas que ejecutarla.
set jit = off
as $$
declare
  v_rol    kuadra.rol_miembro := kuadra.rol_en(p_org_id);
  v_rutas  uuid[];
  v_limite int := least(greatest(coalesce(p_limite, 50), 1), 500);
  v_salida jsonb;
begin
  if v_rol is null or v_rol not in ('admin', 'supervisor') then
    raise exception 'Sin permiso para ver la bandeja de verificacion' using errcode = '42501';
  end if;
  select coalesce(array_agg(r.id), array[]::uuid[]) into v_rutas
    from kuadra.rutas r
   where r.org_id = p_org_id and kuadra.ruta_visible(p_org_id, r.id);

  with pendientes as materialized (
    select p.* from kuadra.pagos p
     where p.org_id = p_org_id and p.estado_verificacion = 'por_verificar'
       and p.metodo = 'digital' and p.anulado_en is null and p.ruta_id = any (v_rutas)
  ),
  corte as (
    select x.synced_at from pendientes x
     where p_despues is null or x.synced_at > p_despues
     order by x.synced_at, x.id offset v_limite - 1 limit 1
  ),
  pagina as materialized (
    select x.* from pendientes x
     where (p_despues is null or x.synced_at > p_despues)
       and x.synced_at <= coalesce((select c.synced_at from corte c), 'infinity'::timestamptz)
  )
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'pago', jsonb_build_object(
               'id', p.id, 'monto', p.monto, 'banco', p.banco, 'referencia', p.referencia,
               'cuenta_destino', p.cuenta_destino, 'grupo_pago_id', p.grupo_pago_id,
               'client_created_at', p.client_created_at, 'synced_at', p.synced_at,
               'lat', p.lat, 'lng', p.lng, 'foto_path', foto.name),
             'cliente', jsonb_build_object('id', cl.id, 'nombre', cl.nombre, 'apodo', cl.apodo),
             'cobrador', case when pf.id is null then null
                              else jsonb_build_object('id', pf.id, 'nombre', pf.nombre) end,
             'ruta', jsonb_build_object('id', ru.id, 'nombre', ru.nombre),
             'cuota_esperada', esperada.valor,
             'total_pendientes', (select count(*) from pendientes),
             'alertas', (
               select coalesce(jsonb_agg(jsonb_build_object('codigo', a.codigo, 'texto', a.texto)
                                         order by a.orden), '[]'::jsonb)
                 from (
                   select 1 as orden, 'referencia_parecida' as codigo,
                          'La referencia se parece a otra ya registrada: ' || parecida.referencia as texto
                    where parecida.referencia is not null
                   union all
                   select 2, 'rechazos_previos', 'Este cliente ya tuvo pagos rechazados'
                    where exists (select 1 from kuadra.pagos r
                                   where r.org_id = p.org_id and r.cliente_id = p.cliente_id
                                     and r.estado_verificacion = 'rechazado')
                   union all
                   select 3, 'monto_distinto',
                          'El monto (' || kuadra.pesos_txt(grupo.total) || ') es distinto a la cuota esperada ('
                          || kuadra.pesos_txt(esperada.valor) || ')'
                    where esperada.valor is not null and grupo.total <> esperada.valor
                   union all
                   select 4, 'cuenta_cobrador', 'Entró a la cuenta personal del cobrador'
                    where p.cuenta_destino = 'cobrador'
                   union all
                   select 5, 'lejos',
                          'Se registró a ' || round(dist.m)::bigint || ' m de la ubicación del cliente'
                    where dist.m > 500
                   union all
                   select 6, 'muchos_digitales',
                          'El cobrador registró ' || rafaga.n || ' pagos digitales en menos de 10 minutos'
                    where rafaga.n >= 5
                   union all
                   select 7, 'caja_cerrada',
                          case when p.cuenta_destino = 'negocio' then 'La caja de esa jornada ya está cerrada'
                               else 'La caja de esa jornada ya está cerrada: este pago ya no se puede resolver' end
                    where ses.estado = 'cerrada'
                   union all
                   select 8, 'credito_no_activo',
                          'El crédito ya no está activo (' || cr.estado::text
                          || '): rechazar no devuelve la deuda a la ruta'
                    where cr.estado not in ('activo', 'pagado')
                   union all
                   select 9, 'sin_foto',
                          case when p.comprobante_path is null then 'Sin foto del comprobante'
                               else 'La foto del comprobante aún no ha llegado' end
                    where foto.name is null
                 ) a))
           order by p.synced_at, p.id), '[]'::jsonb)
    into v_salida
    from pagina p
    join kuadra.clientes cl on cl.org_id = p.org_id and cl.id = p.cliente_id
    join kuadra.rutas ru on ru.org_id = p.org_id and ru.id = p.ruta_id
    join kuadra.creditos cr on cr.id = p.credito_id
    left join kuadra.perfiles pf on pf.id = p.cobrador_id
    left join kuadra.sesiones_caja ses on ses.id = p.sesion_caja_id
    left join lateral (
      select o.name from storage.objects o
       where o.bucket_id = 'kuadra-comprobantes'
         and o.name = p.org_id::text || '/pagos/' || p.id::text || '.webp') foto on true
    left join lateral (
      select o.referencia from kuadra.pagos o
       where o.referencia is not null
         and kuadra.variantes_referencia(o.referencia) operator(pg_catalog.&&) kuadra.variantes_referencia(p.referencia)
         and o.org_id = p.org_id and o.id <> p.id
       -- El orden obliga a buscar por el indice (sin el, "limit 1" tienta a recorrer la tabla).
       order by o.synced_at desc
       limit 1) parecida on true
    -- Lo que el cliente debia en la cuota mas antigua que toco este cobro (antes de este cobro).
    left join lateral (
      select c.valor - coalesce((
               select sum(a2.monto) from kuadra.asignaciones_pago a2
                 join kuadra.pagos p2 on p2.id = a2.pago_id
                where a2.cuota_id = c.id and a2.revertida_en is null and a2.creada_en < a.creada_en
                  and p2.grupo_pago_id <> p.grupo_pago_id
                  and p2.anulado_en is null and p2.estado_verificacion <> 'rechazado'), 0)::bigint as valor
        from kuadra.pagos g
        join kuadra.asignaciones_pago a on a.pago_id = g.id and a.revertida_en is null
        join kuadra.cuotas c on c.id = a.cuota_id
       where g.org_id = p.org_id and g.grupo_pago_id = p.grupo_pago_id
       order by c.vencimiento, c.numero
       limit 1) esperada on true
    cross join lateral (
      select coalesce(sum(g.monto), 0)::bigint as total from kuadra.pagos g
       where g.org_id = p.org_id and g.grupo_pago_id = p.grupo_pago_id
         and g.anulado_en is null and g.estado_verificacion <> 'rechazado') grupo
    cross join lateral (
      select case when p.lat is null or p.lng is null or cl.lat is null or cl.lng is null then null
             else 2 * 6371000 * asin(sqrt(least(1.0,
                    power(sin(radians(p.lat - cl.lat) / 2), 2)
                    + cos(radians(cl.lat)) * cos(radians(p.lat)) * power(sin(radians(p.lng - cl.lng) / 2), 2))))
             end as m) dist
    cross join lateral (
      select count(*) as n from kuadra.pagos g
       where g.org_id = p.org_id and g.cobrador_id = p.cobrador_id and g.metodo = 'digital'
         and g.anulado_en is null
         and coalesce(g.client_created_at, g.synced_at)
             between coalesce(p.client_created_at, p.synced_at) - interval '5 minutes'
                 and coalesce(p.client_created_at, p.synced_at) + interval '5 minutes') rafaga;

  return v_salida;
end
$$;

-- ---------------------------------------------------------------------------
-- Comprobantes en Storage (bucket privado)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kuadra-comprobantes', 'kuadra-comprobantes', false, 307200, array['image/webp', 'image/jpeg'])
on conflict (id) do nothing;

-- Ruta valida: <org_id>/(pagos|gastos)/<id>.webp y el registro existe en esa organizacion.
-- Acceso: el cobrador dueno (miembro activo) o admin/supervisor que vea la ruta.
create or replace function kuadra.acceso_comprobante(p_nombre text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_org    uuid;
  v_id     uuid;
  v_tipo   text;
  v_ruta   uuid;
  v_dueno  uuid;
  v_rol    kuadra.rol_miembro;
  c_uuid   constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
begin
  if v_uid is null or p_nombre is null
     or p_nombre !~ ('^' || c_uuid || '/(pagos|gastos)/' || c_uuid || '\.webp$') then
    return false;
  end if;
  v_org := (storage.foldername(p_nombre))[1]::uuid;
  v_tipo := (storage.foldername(p_nombre))[2];
  v_id := left(split_part(p_nombre, '/', 3), 36)::uuid;
  v_rol := kuadra.rol_en(v_org);
  if v_rol is null then
    return false;
  end if;
  if v_tipo = 'pagos' then
    select p.ruta_id, p.cobrador_id into v_ruta, v_dueno from kuadra.pagos p where p.org_id = v_org and p.id = v_id;
  else
    select g.ruta_id, g.cobrador_id into v_ruta, v_dueno from kuadra.gastos g where g.org_id = v_org and g.id = v_id;
  end if;
  if v_ruta is null then
    return false;
  end if;
  return coalesce(v_dueno = v_uid, false)
         or (v_rol in ('admin', 'supervisor') and kuadra.ruta_visible(v_org, v_ruta));
end
$$;

-- Solo politicas de este bucket; sin UPDATE ni DELETE.
drop policy if exists kuadra_comprobantes_ins on storage.objects;
create policy kuadra_comprobantes_ins on storage.objects for insert to authenticated
  with check (bucket_id = 'kuadra-comprobantes' and kuadra.acceso_comprobante(name));
drop policy if exists kuadra_comprobantes_sel on storage.objects;
create policy kuadra_comprobantes_sel on storage.objects for select to authenticated
  using (bucket_id = 'kuadra-comprobantes' and kuadra.acceso_comprobante(name));

-- ---------------------------------------------------------------------------
-- Pago recibido en la oficina (WhatsApp, banco o efectivo). Solo admin / supervisor de la ruta.
-- Digital: nace 'verificado' y a la cuenta del negocio. Idempotente por id.
-- p = { id, org_id, credito_id, metodo, monto, banco?, referencia? }
-- ---------------------------------------------------------------------------
create or replace function kuadra.registrar_pago_oficina(p jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_id      uuid;
  v_org     uuid;
  v_credito uuid;
  v_metodo  text;
  v_monto   bigint;
  v_banco   text;
  v_ref     text;
  v_digital boolean;
  v_cr      kuadra.creditos%rowtype;
  v_ant     kuadra.pagos%rowtype;
  v_saldo   bigint;
  v_rol     kuadra.rol_miembro;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'La solicitud debe ser un objeto JSON' using errcode = '22023';
  end if;
  v_id := (p ->> 'id')::uuid;
  v_org := (p ->> 'org_id')::uuid;
  v_credito := (p ->> 'credito_id')::uuid;
  v_metodo := p ->> 'metodo';
  if coalesce(p ->> 'monto', '') !~ '^[0-9]{1,15}$' then
    raise exception 'El monto debe ser un entero mayor que cero' using errcode = '22023';
  end if;
  v_monto := (p ->> 'monto')::bigint;
  v_banco := nullif(btrim(coalesce(p ->> 'banco', '')), '');
  v_ref := nullif(btrim(coalesce(p ->> 'referencia', '')), '');
  if v_id is null or v_org is null or v_credito is null then
    raise exception 'Faltan campos obligatorios (id, org_id, credito_id)' using errcode = '22023';
  end if;
  if v_metodo is null or v_metodo not in ('efectivo', 'digital') then
    raise exception 'metodo debe ser efectivo o digital' using errcode = '22023';
  end if;
  if v_monto <= 0 then
    raise exception 'El monto debe ser un entero mayor que cero' using errcode = '22023';
  end if;
  v_digital := v_metodo = 'digital';
  if v_digital and (v_banco is null or v_ref is null) then
    raise exception 'El pago digital exige banco y referencia' using errcode = '22023';
  end if;

  v_rol := kuadra.rol_en(v_org);
  select * into v_cr from kuadra.creditos c where c.org_id = v_org and c.id = v_credito;
  if v_rol is null or v_rol not in ('admin', 'supervisor') or v_cr.id is null
     or not kuadra.ruta_visible(v_org, v_cr.ruta_id) then
    raise exception 'Credito no encontrado o sin permiso' using errcode = '42501';
  end if;

  -- Mismo orden de bloqueo que asignar_pago: serializa con otros pagos del credito.
  perform 1 from kuadra.cuotas c where c.credito_id = v_credito order by c.vencimiento, c.numero for update;

  select * into v_ant from kuadra.pagos g where g.id = v_id;
  if found then
    if v_ant.org_id = v_org and v_ant.credito_id = v_credito and v_ant.monto = v_monto
       and v_ant.metodo::text = v_metodo and v_ant.origen = 'oficina' then
      return v_id;
    end if;
    raise exception 'Ya existe un pago con ese id y datos distintos' using errcode = '23505';
  end if;

  select * into v_cr from kuadra.creditos c where c.id = v_credito;
  if v_cr.estado <> 'activo' then
    raise exception 'El credito no esta activo' using errcode = '55000';
  end if;
  select coalesce(sum(s.saldo), 0) into v_saldo from kuadra.saldos_cuota s where s.credito_id = v_credito;
  if v_monto > v_saldo then
    raise exception 'El monto supera el saldo del credito (%)', v_saldo using errcode = '22023';
  end if;

  insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, metodo, cuenta_destino, monto,
                            banco, referencia, origen, estado_verificacion, verificado_por, verificado_en,
                            client_created_at)
  values (v_id, v_org, v_credito, v_cr.cliente_id, v_cr.ruta_id, v_metodo::kuadra.metodo_pago,
          case when v_digital then 'negocio'::kuadra.cuenta_destino end, v_monto,
          case when v_digital then v_banco end, case when v_digital then v_ref end,
          'oficina',
          case when v_digital then 'verificado' else 'no_aplica' end::kuadra.estado_verificacion,
          case when v_digital then v_uid end, case when v_digital then now() end, now());

  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_org, v_uid, 'registrar_pago_oficina', 'pagos', v_id,
          jsonb_build_object('rol', v_rol, 'monto', v_monto, 'metodo', v_metodo, 'credito_id', v_credito));
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- Novedades de la ruta: pagos de hoy hechos en oficina y rechazos (ultimos 7 dias).
-- p_desde filtra lo ocurrido despues de ese momento (sondeo liviano desde el telefono).
-- SECURITY INVOKER: la RLS decide.
-- ---------------------------------------------------------------------------
create or replace function kuadra.novedades_ruta(p_ruta_id uuid, p_desde timestamptz default null)
returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_ruta kuadra.rutas;
  v_zona text;
begin
  select r.* into v_ruta from kuadra.rutas r where r.id = p_ruta_id;
  if v_ruta.id is null or not kuadra.ruta_visible(v_ruta.org_id, v_ruta.id) then
    raise exception 'Ruta no disponible' using errcode = '42501';
  end if;
  select o.zona_horaria into v_zona from kuadra.organizaciones o where o.id = v_ruta.org_id;

  return jsonb_build_object(
    'generado_en', clock_timestamp(),
    'pagos_oficina', (
      select coalesce(jsonb_agg(to_jsonb(p) order by p.synced_at, p.id), '[]'::jsonb)
        from kuadra.pagos p
       where p.org_id = v_ruta.org_id and p.ruta_id = v_ruta.id and p.origen = 'oficina'
         and p.metodo <> 'compensacion' and p.anulado_en is null
         and p.synced_at >= (timezone(v_zona, now())::date)::timestamp at time zone v_zona
         and (p_desde is null or p.synced_at > p_desde)),
    'rechazos', (
      select coalesce(jsonb_agg(jsonb_build_object(
                'id', p.id, 'cliente_id', p.cliente_id, 'credito_id', p.credito_id, 'monto', p.monto,
                'banco', p.banco, 'referencia', p.referencia, 'motivo', p.motivo_rechazo,
                'rechazado_en', p.verificado_en, 'client_created_at', p.client_created_at)
              order by p.verificado_en, p.id), '[]'::jsonb)
        from kuadra.pagos p
       where p.org_id = v_ruta.org_id and p.ruta_id = v_ruta.id
         and p.estado_verificacion = 'rechazado'
         and p.verificado_en > now() - interval '7 days'
         and (p_desde is null or p.verificado_en > p_desde)
         and (kuadra.rol_en(v_ruta.org_id) <> 'cobrador' or p.cobrador_id = auth.uid())));
end
$$;

-- descargar_ruta: igual a la migracion 600 y ademas incluye pagos_oficina y rechazos.
create or replace function kuadra.descargar_ruta(p_ruta_id uuid)
returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_ruta      kuadra.rutas;
  v_org       kuadra.organizaciones;
  v_sesion    jsonb;
  v_sesion_id uuid;
  v_nov       jsonb;
begin
  select r.* into v_ruta from kuadra.rutas r where r.id = p_ruta_id;
  if v_ruta.id is null or not kuadra.ruta_visible(v_ruta.org_id, v_ruta.id) then
    raise exception 'Ruta no disponible' using errcode = '42501';
  end if;
  select o.* into v_org from kuadra.organizaciones o where o.id = v_ruta.org_id;

  select s.id, jsonb_build_object('id', s.id, 'fecha', s.fecha, 'estado', s.estado, 'base_inicial', s.base_inicial)
    into v_sesion_id, v_sesion
    from kuadra.sesiones_caja s
   where s.ruta_id = v_ruta.id and s.estado = 'abierta'
   order by s.fecha desc limit 1;

  v_nov := kuadra.novedades_ruta(v_ruta.id, null);

  return jsonb_build_object(
    'generado_en', clock_timestamp(),
    'ruta', to_jsonb(v_ruta),
    'org', jsonb_build_object('id', v_org.id, 'nombre', v_org.nombre, 'config', v_org.config,
                              'zona_horaria', v_org.zona_horaria),
    'sesion_abierta', v_sesion,
    'clientes', (select coalesce(jsonb_agg(to_jsonb(c) order by c.nombre, c.id), '[]'::jsonb)
                   from kuadra.clientes c where c.ruta_id = v_ruta.id),
    'creditos', (select coalesce(jsonb_agg(
                          to_jsonb(cr) || jsonb_build_object(
                            'saldo', sc.saldo, 'pagado', sc.pagado, 'dias_mora', sc.dias_mora,
                            'rango_aging', sc.rango_aging,
                            'proxima_cuota_vencimiento', sc.proxima_cuota_vencimiento)
                          order by cr.creada_en, cr.id), '[]'::jsonb)
                   from kuadra.creditos cr
                   join kuadra.saldos_credito sc on sc.credito_id = cr.id
                  where cr.ruta_id = v_ruta.id and cr.estado = 'activo'),
    'cuotas', (select coalesce(jsonb_agg(
                        jsonb_build_object('id', q.cuota_id, 'credito_id', q.credito_id, 'numero', q.numero,
                                           'vencimiento', q.vencimiento, 'valor', q.valor,
                                           'pagado', q.pagado, 'saldo', q.saldo)
                        order by q.vencimiento, q.numero, q.cuota_id), '[]'::jsonb)
                 from kuadra.saldos_cuota q
                 join kuadra.creditos cr on cr.id = q.credito_id
                where cr.ruta_id = v_ruta.id and cr.estado = 'activo' and q.saldo > 0),
    'plantillas', (select coalesce(jsonb_agg(to_jsonb(p) order by p.nombre, p.id), '[]'::jsonb)
                     from kuadra.plantillas_credito p where p.org_id = v_ruta.org_id and p.activa),
    'pagos_sesion', (select coalesce(jsonb_agg(to_jsonb(pg) order by pg.client_created_at, pg.id), '[]'::jsonb)
                       from kuadra.pagos pg
                      where v_sesion_id is not null and pg.sesion_caja_id = v_sesion_id),
    'pagos_oficina', v_nov -> 'pagos_oficina',
    'rechazos', v_nov -> 'rechazos');
end
$$;

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
revoke all on function
  kuadra.clave_referencia(text), kuadra.variantes_referencia(text), kuadra.pesos_txt(bigint),
  kuadra.bandeja_verificacion(uuid, int, timestamptz), kuadra.acceso_comprobante(text),
  kuadra.registrar_pago_oficina(jsonb), kuadra.novedades_ruta(uuid, timestamptz),
  kuadra.descargar_ruta(uuid)
  from public, anon;
grant execute on function
  kuadra.clave_referencia(text), kuadra.variantes_referencia(text),
  kuadra.bandeja_verificacion(uuid, int, timestamptz), kuadra.acceso_comprobante(text),
  kuadra.registrar_pago_oficina(jsonb), kuadra.novedades_ruta(uuid, timestamptz),
  kuadra.descargar_ruta(uuid)
  to authenticated, service_role;
