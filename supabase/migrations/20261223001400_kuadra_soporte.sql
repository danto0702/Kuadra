-- Kuadra de PascalIA - Acceso temporal de soporte, de solo lectura y con registro. Solo schema kuadra.
-- Idempotente. La empresa autoriza (autorizar_soporte), la plataforma registra cada ingreso
-- (soporte_entrar) y sin un ingreso registrado en la ultima hora no se lee nada, ni por la API.

-- ---------------------------------------------------------------------------
-- 1. Concesiones: sin beneficiario fijo y con el ultimo ingreso
-- ---------------------------------------------------------------------------
-- admin_id null = cualquier administrador de la plataforma.
alter table kuadra.concesiones_soporte alter column admin_id drop not null;
alter table kuadra.concesiones_soporte add column if not exists ultimo_ingreso_en timestamptz;
alter table kuadra.concesiones_soporte add column if not exists ultimo_ingreso_por uuid
  references kuadra.plataforma_admins (user_id);

-- "hasta" solo se acorta (trigger concesiones_transiciones, sin cambios).
drop trigger if exists proteger_columnas on kuadra.concesiones_soporte;
create trigger proteger_columnas before update on kuadra.concesiones_soporte
  for each row execute function kuadra.proteger_columnas('hasta,ultimo_ingreso_en,ultimo_ingreso_por');
alter table kuadra.concesiones_soporte enable always trigger proteger_columnas;

-- Solo se crean con autorizar_soporte: asi las reglas no se pueden saltar.
revoke insert on kuadra.concesiones_soporte from authenticated;
drop policy if exists concesiones_ins on kuadra.concesiones_soporte;

drop policy if exists concesiones_sel on kuadra.concesiones_soporte;
create policy concesiones_sel on kuadra.concesiones_soporte for select to authenticated
  using (kuadra.rol_en(org_id) = 'admin'
         or admin_id = auth.uid()
         or (admin_id is null and kuadra.es_plataforma_admin()));

-- Acceso de soporte vigente para quien llama (solo lectura): concesion sin vencer y un ingreso
-- propio registrado hace menos de una hora.
create or replace function kuadra.soporte_activo(p_org uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from kuadra.concesiones_soporte c
    join kuadra.plataforma_admins pa on pa.user_id = auth.uid()
    where c.org_id = p_org
      and (c.admin_id is null or c.admin_id = auth.uid())
      and c.hasta > now()
      and c.ultimo_ingreso_por = auth.uid()
      and c.ultimo_ingreso_en > now() - interval '1 hour')
$$;

-- El permiso ya no abre las tablas por la API: solo soporte_ver, que no entrega datos de contacto.
do $$
declare
  r record;
begin
  for r in select tablename, policyname, qual from pg_catalog.pg_policies
            where schemaname = 'kuadra' and qual like '%soporte_activo(%' loop
    execute format('alter policy %I on kuadra.%I using (%s)', r.policyname, r.tablename,
                   regexp_replace(r.qual, '\s+OR\s+(kuadra\.)?soporte_activo\((org_id|id)\)', '', 'g'));
  end loop;
  if exists (select 1 from pg_catalog.pg_policies
              where schemaname = 'kuadra' and (qual like '%soporte_activo(%' or with_check like '%soporte_activo(%')) then
    raise exception 'Quedan politicas que abren tablas al soporte';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. La empresa: autorizar y consultar
-- ---------------------------------------------------------------------------
-- Forma publica de una concesion. Nunca incluye quien de la plataforma entro.
create or replace function kuadra.concesion_json(c kuadra.concesiones_soporte)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', c.id,
    'motivo', c.motivo,
    'creada_en', c.creada_en,
    'creada_por_nombre', (select p.nombre from kuadra.perfiles p where p.id = c.creada_por),
    'hasta', c.hasta,
    'revocada', exists (select 1 from kuadra.auditoria a
                         where a.org_id = c.org_id and a.accion = 'revocar_soporte' and a.fila_id = c.id),
    'ingresos', (select coalesce(jsonb_agg(x.creado_en order by x.secuencia desc), '[]'::jsonb)
                   from (select a.creado_en, a.secuencia from kuadra.auditoria a
                          where a.org_id = c.org_id and a.accion = 'soporte_ingreso' and a.fila_id = c.id
                          order by a.secuencia desc limit 50) x))
$$;

-- Funciona tambien con la suscripcion en solo lectura: esta tabla no lleva ese disparador.
create or replace function kuadra.autorizar_soporte(p_org_id uuid, p_motivo text, p_horas integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_fila   kuadra.concesiones_soporte;
begin
  perform kuadra.exigir_admin_org(p_org_id);
  if length(v_motivo) < 5 or length(v_motivo) > 300 then
    raise exception 'Escribe el motivo (entre 5 y 300 caracteres)' using errcode = '22023';
  end if;
  if p_horas is null or p_horas not in (24, 72, 168) then
    raise exception 'La duración debe ser de 1, 3 o 7 días' using errcode = '22023';
  end if;
  -- una sola autorizacion a la vez por empresa, tambien con dos llamadas simultaneas
  perform pg_advisory_xact_lock(hashtextextended('kuadra.soporte:' || p_org_id::text, 0));
  if exists (select 1 from kuadra.concesiones_soporte c
              where c.org_id = p_org_id and c.hasta > clock_timestamp()) then
    raise exception 'Ya hay un acceso de soporte vigente. Quítalo antes de autorizar otro'
      using errcode = '55000';
  end if;
  insert into kuadra.concesiones_soporte (org_id, motivo, creada_por, hasta)
  values (p_org_id, v_motivo, auth.uid(), now() + make_interval(hours => p_horas))
  returning * into v_fila;
  return kuadra.concesion_json(v_fila);
end
$$;

create or replace function kuadra.soporte_estado(p_org_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform kuadra.exigir_admin_org(p_org_id);
  return jsonb_build_object(
    'vigente', (select kuadra.concesion_json(c) from kuadra.concesiones_soporte c
                 where c.org_id = p_org_id and c.hasta > clock_timestamp()
                 order by c.hasta desc, c.id limit 1),
    'historial', (select coalesce(jsonb_agg(kuadra.concesion_json(c) order by c.creada_en desc, c.id), '[]'::jsonb)
                    from kuadra.concesiones_soporte c
                   where c.id in (select x.id from kuadra.concesiones_soporte x
                                   where x.org_id = p_org_id order by x.creada_en desc, x.id limit 20)));
end
$$;

-- ---------------------------------------------------------------------------
-- 3. La plataforma: ver permisos e ingresar (cada ingreso queda a la vista de la empresa)
-- ---------------------------------------------------------------------------
create or replace function kuadra.soporte_entrar(p_org_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_fila kuadra.concesiones_soporte;
begin
  perform kuadra.exigir_plataforma();
  select * into v_fila from kuadra.concesiones_soporte c
   where c.org_id = p_org_id and c.hasta > clock_timestamp()
     and (c.admin_id is null or c.admin_id = auth.uid())
   order by c.hasta desc, c.id limit 1
   for update;
  if not found then
    raise exception 'La empresa no ha autorizado el acceso o ya venció' using errcode = '42501';
  end if;
  -- un ingreso propio aun vigente no se registra dos veces
  if v_fila.ultimo_ingreso_por is distinct from auth.uid()
     or v_fila.ultimo_ingreso_en is null
     or v_fila.ultimo_ingreso_en <= now() - interval '1 hour' then
    update kuadra.concesiones_soporte
       set ultimo_ingreso_en = now(), ultimo_ingreso_por = auth.uid()
     where id = v_fila.id
    returning * into v_fila;
    insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
    values (p_org_id, auth.uid(), 'soporte_ingreso', 'concesiones_soporte', v_fila.id, '{}'::jsonb);
    perform kuadra.evento('soporte_ingreso', p_org_id, jsonb_build_object('concesion', v_fila.id));
  end if;
  return jsonb_build_object('hasta', v_fila.hasta,
                            'ingreso_vence', least(v_fila.ultimo_ingreso_en + interval '1 hour', v_fila.hasta));
end
$$;

create or replace function kuadra.plataforma_soporte(p_org_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform kuadra.exigir_plataforma();
  return (select coalesce(jsonb_agg(jsonb_build_object(
                    'org_id', c.org_id, 'org_nombre', o.nombre, 'motivo', c.motivo,
                    'creada_en', c.creada_en, 'hasta', c.hasta) order by c.hasta, c.id), '[]'::jsonb)
            from kuadra.concesiones_soporte c
            join kuadra.organizaciones o on o.id = c.org_id
           where c.hasta > clock_timestamp()
             and (c.admin_id is null or c.admin_id = auth.uid())
             and (p_org_id is null or c.org_id = p_org_id));
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Consulta de solo lectura: unica puerta del soporte a los datos. SECURITY DEFINER, asi que cada
--    consulta filtra por p_org_id. Sin documento, telefonos, direccion, coordenadas, referencias ni fotos.
-- ---------------------------------------------------------------------------
create or replace function kuadra.soporte_ver(
  p_org_id uuid, p_vista text, p_id uuid default null, p_busqueda text default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_q      text;
  v_salida jsonb;
begin
  if not kuadra.soporte_activo(p_org_id) then
    raise exception 'El acceso de soporte no está activo o ya venció. Vuelve a entrar'
      using errcode = '42501';
  end if;

  if p_vista = 'resumen' then
    return jsonb_build_object(
      'rutas', (select coalesce(jsonb_agg(jsonb_build_object(
                  'nombre', r.nombre, 'activa', r.activa,
                  'cobrador', (select p.nombre from kuadra.perfiles p where p.id = r.cobrador_id),
                  'clientes', (select count(*) from kuadra.clientes c where c.org_id = p_org_id and c.ruta_id = r.id))
                  order by r.nombre, r.id), '[]'::jsonb)
                  from kuadra.rutas r where r.org_id = p_org_id),
      'personas', (select coalesce(jsonb_agg(jsonb_build_object(
                     'nombre', p.nombre, 'usuario', p.usuario, 'rol', m.rol, 'activo', m.activo)
                     order by p.nombre, m.id), '[]'::jsonb)
                     from kuadra.membresias m join kuadra.perfiles p on p.id = m.perfil_id
                    where m.org_id = p_org_id),
      'cajas_abiertas', (select coalesce(jsonb_agg(jsonb_build_object(
                           'ruta', r.nombre, 'fecha', s.fecha, 'estado', s.estado)
                           order by s.fecha desc, r.nombre, s.id), '[]'::jsonb)
                           from kuadra.sesiones_caja s
                           join kuadra.rutas r on r.org_id = s.org_id and r.id = s.ruta_id
                          where s.org_id = p_org_id and s.estado <> 'cerrada'),
      'por_verificar', (select jsonb_build_object('cantidad', count(*), 'monto', coalesce(sum(p.monto), 0))
                          from kuadra.pagos p
                         where p.org_id = p_org_id and p.metodo = 'digital'
                           and p.estado_verificacion = 'por_verificar' and p.anulado_en is null));

  elsif p_vista = 'clientes' then
    v_q := translate(lower(btrim(coalesce(p_busqueda, ''))), 'áéíóúü', 'aeiouu');
    if length(v_q) < 2 then
      raise exception 'Escribe al menos 2 letras para buscar' using errcode = '22023';
    end if;
    select coalesce(jsonb_agg(x.j order by x.nombre, x.id), '[]'::jsonb) into v_salida
      from (select c.nombre, c.id, jsonb_build_object(
                     'id', c.id, 'nombre', c.nombre, 'ruta', r.nombre, 'bloqueado', c.bloqueado,
                     'creditos_vigentes', (select count(*) from kuadra.creditos cr
                                            where cr.org_id = p_org_id and cr.cliente_id = c.id
                                              and cr.estado = 'activo')) as j
              from kuadra.clientes c
              join kuadra.rutas r on r.org_id = c.org_id and r.id = c.ruta_id
             where c.org_id = p_org_id
               and (position(v_q in translate(lower(c.nombre), 'áéíóúü', 'aeiouu')) > 0
                    or position(v_q in translate(lower(coalesce(c.apodo, '')), 'áéíóúü', 'aeiouu')) > 0)
             order by c.nombre, c.id limit 50) x;
    return v_salida;

  elsif p_vista = 'cliente' then
    select jsonb_build_object(
             'id', c.id, 'nombre', c.nombre, 'ruta', r.nombre, 'bloqueado', c.bloqueado,
             'creditos', (select coalesce(jsonb_agg(jsonb_build_object(
                 'id', cr.id, 'estado', cr.estado, 'fecha_inicio', cr.fecha_inicio, 'total', cr.total,
                 'saldo', (select s.saldo from kuadra.saldos_credito s where s.org_id = p_org_id and s.credito_id = cr.id),
                 'cuotas', (select coalesce(jsonb_agg(jsonb_build_object(
                              'numero', q.numero, 'vencimiento', q.vencimiento, 'valor', q.valor,
                              'saldo', q.saldo, 'estado', q.estado) order by q.numero), '[]'::jsonb)
                              from kuadra.saldos_cuota q where q.org_id = p_org_id and q.credito_id = cr.id),
                 'pagos', (select coalesce(jsonb_agg(jsonb_build_object(
                             'monto', p.monto, 'metodo', p.metodo,
                             'estado', case when p.anulado_en is not null then 'anulado'
                                            when p.estado_verificacion = 'no_aplica' then 'vigente'
                                            else p.estado_verificacion::text end,
                             'fecha', coalesce(p.client_created_at, p.synced_at))
                             order by coalesce(p.client_created_at, p.synced_at) desc, p.id), '[]'::jsonb)
                             from kuadra.pagos p where p.org_id = p_org_id and p.credito_id = cr.id))
                 order by cr.fecha_inicio desc, cr.id), '[]'::jsonb)
                 from kuadra.creditos cr where cr.org_id = p_org_id and cr.cliente_id = c.id))
      into v_salida
      from kuadra.clientes c
      join kuadra.rutas r on r.org_id = c.org_id and r.id = c.ruta_id
     where c.org_id = p_org_id and c.id = p_id;
    if v_salida is null then
      raise exception 'Cliente no encontrado' using errcode = '22023';
    end if;
    return v_salida;

  elsif p_vista = 'cajas' then
    select coalesce(jsonb_agg(x.j order by x.fecha desc, x.ruta, x.id), '[]'::jsonb) into v_salida
      from (select s.fecha, s.id, r.nombre as ruta, jsonb_build_object(
                     'ruta', r.nombre, 'fecha', s.fecha, 'estado', s.estado, 'base_inicial', s.base_inicial,
                     'efectivo_esperado', s.efectivo_esperado, 'efectivo_contado', s.efectivo_contado,
                     'diferencia', s.diferencia) as j
              from kuadra.sesiones_caja s
              join kuadra.rutas r on r.org_id = s.org_id and r.id = s.ruta_id
             where s.org_id = p_org_id
             order by s.fecha desc, r.nombre, s.id limit 30) x;
    return v_salida;

  elsif p_vista = 'historial' then
    -- sin la columna "datos"; quien no es de la empresa aparece como PascalIA
    select coalesce(jsonb_agg(x.j order by x.secuencia desc), '[]'::jsonb) into v_salida
      from (select a.secuencia, jsonb_build_object(
                     'fecha', a.creado_en, 'accion', a.accion, 'tabla', a.tabla,
                     'actor', case when a.actor is null then 'Sistema'
                                   when a.accion = 'soporte_ingreso' then 'PascalIA'
                                   else coalesce((select p.nombre from kuadra.perfiles p
                                                   join kuadra.membresias m on m.perfil_id = p.id
                                                  where p.id = a.actor and m.org_id = p_org_id),
                                                 'PascalIA') end) as j
              from kuadra.auditoria a
             where a.org_id = p_org_id
             order by a.secuencia desc limit 100) x;
    return v_salida;
  end if;

  raise exception 'Vista no válida' using errcode = '22023';
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Privilegios
-- ---------------------------------------------------------------------------
revoke all on function kuadra.concesion_json(kuadra.concesiones_soporte)
  from public, anon, authenticated, service_role;
revoke all on function
  kuadra.autorizar_soporte(uuid, text, integer), kuadra.soporte_estado(uuid), kuadra.soporte_entrar(uuid),
  kuadra.plataforma_soporte(uuid), kuadra.soporte_ver(uuid, text, uuid, text)
  from public, anon;
grant execute on function
  kuadra.autorizar_soporte(uuid, text, integer), kuadra.soporte_estado(uuid), kuadra.soporte_entrar(uuid),
  kuadra.plataforma_soporte(uuid), kuadra.soporte_ver(uuid, text, uuid, text)
  to authenticated;
