-- Kuadra de PascalIA - Varios creditos activos por cliente. Solo schema kuadra. Idempotente.
-- Un cobro puede repartirse entre creditos del mismo cliente: varios pagos con el mismo grupo_pago_id.
-- La misma transferencia (banco + referencia) puede entonces estar en varios pagos vigentes, pero solo
-- si son del mismo cobro: mismo grupo, cliente, cobrador, jornada y hora del telefono, y otro credito.
-- Cualquier otro caso sigue siendo 23505 sobre pagos_referencia_uq. No se tocan datos.

-- ---------------------------------------------------------------------------
-- 1. La regla. Primero se instala la nueva proteccion y despues se retira el indice anterior: en
--    ningun momento queda una referencia sin proteger.
-- ---------------------------------------------------------------------------
-- AFTER: corre despues de la RLS (quien no tiene permiso no averigua si una referencia existe) y no
-- se dispara con los reintentos que "on conflict do nothing" ignora. El candado por referencia
-- serializa a quienes la usan a la vez; el indice por credito protege ademas por si solo.
create or replace function kuadra.pagos_referencia_compartida()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_banco text := lower(btrim(coalesce(new.banco, '')));
begin
  if new.anulado_en is not null or new.estado_verificacion = 'rechazado' then
    return null;
  end if;
  -- En una actualizacion solo importa si el pago vuelve a estar vigente o cambia de referencia o banco.
  if tg_op = 'UPDATE' then
    if old.anulado_en is null and old.estado_verificacion <> 'rechazado'
       and old.referencia is not distinct from new.referencia and old.banco is not distinct from new.banco then
      return null;
    end if;
  end if;
  -- Con una instantanea fija no se veria lo confirmado por otros despues de esperar el candado.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Los pagos con referencia se registran en aislamiento read committed' using errcode = '0A000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    'kuadra.referencia:' || new.org_id::text || ':' || v_banco || ':' || new.referencia_normalizada, 0));
  if exists (
    select 1 from kuadra.pagos o
     where o.org_id = new.org_id and lower(btrim(coalesce(o.banco, ''))) = v_banco
       and o.referencia_normalizada = new.referencia_normalizada
       and o.anulado_en is null and o.estado_verificacion <> 'rechazado'
       and o.id <> new.id
       and not (o.grupo_pago_id = new.grupo_pago_id and o.cliente_id = new.cliente_id
                and o.credito_id <> new.credito_id and o.origen = new.origen
                and o.cobrador_id is not distinct from new.cobrador_id
                and o.sesion_caja_id is not distinct from new.sesion_caja_id
                and coalesce(o.client_created_at = new.client_created_at, false))) then
    raise exception 'duplicate key value violates unique constraint "pagos_referencia_uq"'
      using errcode = '23505', constraint = 'pagos_referencia_uq';
  end if;
  return null;
end
$$;
revoke all on function kuadra.pagos_referencia_compartida() from public, anon, authenticated;

drop trigger if exists aa_referencia on kuadra.pagos;
create trigger aa_referencia after insert or update of referencia, banco, estado_verificacion, anulado_en on kuadra.pagos
  for each row when (new.referencia is not null)
  execute function kuadra.pagos_referencia_compartida();
alter table kuadra.pagos enable always trigger aa_referencia;

-- El indice conserva el nombre, las columnas normalizadas y el filtro, y suma el credito.
do $$
begin
  if position('credito_id' in coalesce(
       (select indexdef from pg_indexes where schemaname = 'kuadra' and indexname = 'pagos_referencia_uq'), '')) = 0 then
    create unique index if not exists pagos_referencia_credito_uq
      on kuadra.pagos (org_id, lower(btrim(coalesce(banco, ''))), referencia_normalizada, credito_id)
      where referencia_normalizada is not null and anulado_en is null and estado_verificacion <> 'rechazado';
    drop index if exists kuadra.pagos_referencia_uq;
    alter index kuadra.pagos_referencia_credito_uq rename to pagos_referencia_uq;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Pago de oficina: acepta grupo_pago_id (igual que la migracion 0700 en lo demas)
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
  v_grupo   uuid;
  v_creado  timestamptz;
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

  -- Un mismo cobro repartido entre creditos del cliente: otra llamada con el mismo grupo_pago_id, por
  -- la misma persona y en los 10 minutos siguientes, comparte la hora del cobro (y puede repetir la
  -- referencia). Fuera de eso cuenta como otro cobro.
  v_grupo := coalesce((p ->> 'grupo_pago_id')::uuid, gen_random_uuid());
  select g.client_created_at into v_creado
    from kuadra.pagos g
    join kuadra.auditoria a on a.org_id = g.org_id and a.fila_id = g.id and a.accion = 'registrar_pago_oficina'
   where g.org_id = v_org and g.grupo_pago_id = v_grupo and g.cliente_id = v_cr.cliente_id
     and g.origen = 'oficina' and a.actor = v_uid and g.synced_at > now() - interval '10 minutes'
   order by g.synced_at limit 1;

  insert into kuadra.pagos (id, org_id, credito_id, cliente_id, ruta_id, metodo, cuenta_destino, monto,
                            banco, referencia, origen, estado_verificacion, verificado_por, verificado_en,
                            client_created_at, grupo_pago_id)
  values (v_id, v_org, v_credito, v_cr.cliente_id, v_cr.ruta_id, v_metodo::kuadra.metodo_pago,
          case when v_digital then 'negocio'::kuadra.cuenta_destino end, v_monto,
          case when v_digital then v_banco end, case when v_digital then v_ref end,
          'oficina',
          case when v_digital then 'verificado' else 'no_aplica' end::kuadra.estado_verificacion,
          case when v_digital then v_uid end, case when v_digital then now() end, coalesce(v_creado, now()),
          v_grupo);

  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_org, v_uid, 'registrar_pago_oficina', 'pagos', v_id,
          jsonb_build_object('rol', v_rol, 'monto', v_monto, 'metodo', v_metodo, 'credito_id', v_credito));
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Bandeja: igual a la migracion 0800, sumando los creditos del cobro y sin falsas alertas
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
                               else 'La caja de esa jornada ya está cerrada: si rechazas, revisa el reintegro al cobrador' end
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
      -- la propia; si no, la de otra parte del mismo cobro (una sola transferencia, una sola foto)
      select o.name
        from kuadra.pagos h
        join storage.objects o on o.bucket_id = 'kuadra-comprobantes'
                              and o.name = h.org_id::text || '/pagos/' || h.id::text || '.webp'
       where h.org_id = p.org_id and h.grupo_pago_id = p.grupo_pago_id and h.cliente_id = p.cliente_id
         and (h.id = p.id or h.referencia_normalizada = p.referencia_normalizada)
       order by h.id <> p.id, h.id
       limit 1) foto on true
    left join lateral (
      select o.referencia from kuadra.pagos o
       where o.referencia is not null
         and kuadra.variantes_referencia(o.referencia) operator(pg_catalog.&&) kuadra.variantes_referencia(p.referencia)
         and o.org_id = p.org_id and o.id <> p.id
         -- la misma transferencia repartida entre creditos no es una referencia repetida
         and not (o.grupo_pago_id = p.grupo_pago_id and o.cliente_id = p.cliente_id
                  and o.credito_id <> p.credito_id and o.referencia_normalizada = p.referencia_normalizada)
       -- El orden obliga a buscar por el indice (sin el, "limit 1" tienta a recorrer la tabla).
       order by o.synced_at desc
       limit 1) parecida on true
    -- Lo que el cliente debia, antes de este cobro, en la cuota mas antigua que este toco de cada
    -- credito (se suman los creditos del cobro).
    left join lateral (
      select sum(q.valor)::bigint as valor
        from (
          select distinct on (c.credito_id) c.valor - coalesce((
                   select sum(a2.monto) from kuadra.asignaciones_pago a2
                     join kuadra.pagos p2 on p2.id = a2.pago_id
                    where a2.cuota_id = c.id and a2.revertida_en is null and a2.creada_en < a.creada_en
                      and p2.grupo_pago_id <> p.grupo_pago_id
                      and p2.anulado_en is null and p2.estado_verificacion <> 'rechazado'), 0) as valor
            from kuadra.pagos g
            join kuadra.asignaciones_pago a on a.pago_id = g.id and a.revertida_en is null
            join kuadra.cuotas c on c.id = a.cuota_id
           where g.org_id = p.org_id and g.grupo_pago_id = p.grupo_pago_id and g.cliente_id = p.cliente_id
           order by c.credito_id, c.vencimiento, c.numero, a.creada_en) q) esperada on true
    cross join lateral (
      select coalesce(sum(g.monto), 0)::bigint as total from kuadra.pagos g
       where g.org_id = p.org_id and g.grupo_pago_id = p.grupo_pago_id and g.cliente_id = p.cliente_id
         and g.anulado_en is null and g.estado_verificacion <> 'rechazado') grupo
    cross join lateral (
      select case when p.lat is null or p.lng is null or cl.lat is null or cl.lng is null then null
             else 2 * 6371000 * asin(sqrt(least(1.0,
                    power(sin(radians(p.lat - cl.lat) / 2), 2)
                    + cos(radians(cl.lat)) * cos(radians(p.lat)) * power(sin(radians(p.lng - cl.lng) / 2), 2))))
             end as m) dist
    cross join lateral (
      select count(distinct g.grupo_pago_id) as n from kuadra.pagos g
       where g.org_id = p.org_id and g.cobrador_id = p.cobrador_id and g.metodo = 'digital'
         and g.anulado_en is null
         and coalesce(g.client_created_at, g.synced_at)
             between coalesce(p.client_created_at, p.synced_at) - interval '5 minutes'
                 and coalesce(p.client_created_at, p.synced_at) + interval '5 minutes') rafaga;

  return v_salida;
end
$$;
