-- Kuadra de PascalIA - Etapa 3A / migracion 600: acceso con usuario+PIN, alta de organizacion,
-- contextos y descarga de ruta. Solo schema kuadra. Idempotente.

-- ---------------------------------------------------------------------------
-- Columnas nuevas
-- ---------------------------------------------------------------------------
alter table kuadra.organizaciones add column if not exists creada_por uuid;
alter table kuadra.perfiles add column if not exists bloqueos_consecutivos integer not null default 0
  check (bloqueos_consecutivos >= 0);
-- La app la consulta para borrar los datos locales tras "cerrar sesiones" (perdida del celular).
alter table kuadra.perfiles add column if not exists sesiones_revocadas_en timestamptz;
grant select (sesiones_revocadas_en) on kuadra.perfiles to authenticated;
create index if not exists organizaciones_creada_por_idx on kuadra.organizaciones (creada_por)
  where creada_por is not null;

-- ---------------------------------------------------------------------------
-- crear_organizacion
-- ---------------------------------------------------------------------------
create or replace function kuadra.crear_organizacion(p_nombre text, p_usuario text, p_nombre_persona text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_org     uuid;
  v_usuario text := lower(btrim(coalesce(p_usuario, '')));
  v_nombre  text := btrim(coalesce(p_nombre, ''));
  v_persona text := btrim(coalesce(p_nombre_persona, ''));
  v_existe  boolean;
begin
  if v_uid is null then
    raise exception 'Se requiere una sesion autenticada' using errcode = '42501';
  end if;
  if v_nombre = '' or length(v_nombre) > 120 then
    raise exception 'El nombre de la organizacion es obligatorio (maximo 120 caracteres)' using errcode = '22023';
  end if;
  -- Serializa por usuario para que el limite no se salte con llamadas concurrentes.
  perform pg_advisory_xact_lock(hashtextextended('kuadra.crear_organizacion:' || v_uid::text, 0));
  if (select count(*) from kuadra.organizaciones o where o.creada_por = v_uid) >= 5 then
    raise exception 'Alcanzaste el limite de 5 organizaciones creadas por usuario' using errcode = '54000';
  end if;

  select exists (select 1 from kuadra.perfiles p where p.id = v_uid) into v_existe;
  if not v_existe then
    if v_usuario !~ '^[a-z0-9._-]{3,32}$' then
      raise exception 'El usuario debe tener 3 a 32 caracteres: letras minusculas, numeros, punto, guion o guion bajo'
        using errcode = '22023';
    end if;
    if v_persona = '' or length(v_persona) > 120 then
      raise exception 'El nombre de la persona es obligatorio (maximo 120 caracteres)' using errcode = '22023';
    end if;
    if exists (select 1 from kuadra.perfiles p where p.usuario = v_usuario) then
      raise exception 'Ese usuario ya esta en uso' using errcode = '23505';
    end if;
    insert into kuadra.perfiles (id, usuario, nombre) values (v_uid, v_usuario, v_persona);
  end if;

  insert into kuadra.organizaciones (nombre, creada_por) values (v_nombre, v_uid) returning id into v_org;
  insert into kuadra.membresias (org_id, perfil_id, rol) values (v_org, v_uid, 'admin');

  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_org, v_uid, 'crear_organizacion', 'organizaciones', v_org,
          jsonb_build_object('perfil_nuevo', not v_existe));
  return v_org;
end
$$;

-- ---------------------------------------------------------------------------
-- mis_contextos (SECURITY INVOKER: la RLS decide que ve cada rol)
-- ---------------------------------------------------------------------------
create or replace function kuadra.mis_contextos()
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'org_id', o.id,
      'org_nombre', o.nombre,
      'rol', m.rol,
      'config', o.config,
      'rutas', coalesce((
        select jsonb_agg(jsonb_build_object('id', r.id, 'nombre', r.nombre, 'cobrador_id', r.cobrador_id)
                         order by r.nombre, r.id)
          from kuadra.rutas r
         where r.org_id = o.id and r.activa
           and (kuadra.ruta_visible(o.id, r.id) or m.rol = 'bodeguero')), '[]'::jsonb))
    order by o.nombre, o.id), '[]'::jsonb)
  from kuadra.membresias m
  join kuadra.organizaciones o on o.id = m.org_id
  where m.perfil_id = auth.uid() and m.activo and o.activa
$$;

-- ---------------------------------------------------------------------------
-- descargar_ruta (SECURITY INVOKER: respeta RLS; una consulta por coleccion)
-- ---------------------------------------------------------------------------
create or replace function kuadra.descargar_ruta(p_ruta_id uuid)
returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_ruta   kuadra.rutas;
  v_org    kuadra.organizaciones;
  v_sesion jsonb;
  v_sesion_id uuid;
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
                      where v_sesion_id is not null and pg.sesion_caja_id = v_sesion_id));
end
$$;

-- ---------------------------------------------------------------------------
-- Intentos de acceso (solo service_role y funciones definer)
-- ---------------------------------------------------------------------------
create table if not exists kuadra.intentos_acceso (
  id                  bigint generated always as identity primary key,
  usuario_normalizado text not null,
  ip_hash             text not null,
  exito               boolean not null,
  creado_en           timestamptz not null default now()
);
create index if not exists intentos_acceso_ip_idx on kuadra.intentos_acceso (ip_hash, creado_en);
create index if not exists intentos_acceso_usuario_idx on kuadra.intentos_acceso (usuario_normalizado, creado_en);

alter table kuadra.intentos_acceso enable row level security;
alter table kuadra.intentos_acceso force row level security;
drop policy if exists dueno_migraciones on kuadra.intentos_acceso;
create policy dueno_migraciones on kuadra.intentos_acceso as permissive for all to current_user
  using (true) with check (true);
revoke all on kuadra.intentos_acceso from public, anon, authenticated;
grant all on kuadra.intentos_acceso to service_role;

create or replace function kuadra.acceso_preparar(p_usuario text, p_ip_hash text)
returns table (perfil_id uuid, bloqueado_hasta timestamptz, limitado_ip boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_usuario text := lower(btrim(coalesce(p_usuario, '')));
  v_id      uuid;
  v_hasta   timestamptz;
  v_fallos  bigint;
begin
  select p.id, case when p.bloqueado_hasta > now() then p.bloqueado_hasta end
    into v_id, v_hasta
    from kuadra.perfiles p where p.usuario = v_usuario;
  select count(*) into v_fallos
    from kuadra.intentos_acceso i
   where i.ip_hash = p_ip_hash and not i.exito and i.creado_en > now() - interval '10 minutes';
  perfil_id := v_id;
  bloqueado_hasta := v_hasta;
  limitado_ip := v_fallos > 30;
  return next;
end
$$;

create or replace function kuadra.acceso_registrar(p_usuario text, p_ip_hash text, p_exito boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_usuario text := lower(btrim(coalesce(p_usuario, '')));
  v_p       kuadra.perfiles;
  v_n       integer;
begin
  insert into kuadra.intentos_acceso (usuario_normalizado, ip_hash, exito)
  values (left(v_usuario, 64), p_ip_hash, coalesce(p_exito, false));

  select p.* into v_p from kuadra.perfiles p where p.usuario = v_usuario for update;
  if v_p.id is null then
    return;
  end if;
  if p_exito then
    update kuadra.perfiles
       set pin_intentos_fallidos = 0, bloqueado_hasta = null, bloqueos_consecutivos = 0
     where id = v_p.id;
  elsif v_p.bloqueado_hasta is not null and v_p.bloqueado_hasta > now() then
    return;  -- ya bloqueado: el intento queda registrado pero no agrava el bloqueo
  else
    v_n := v_p.pin_intentos_fallidos + 1;
    if v_n >= 5 then
      update kuadra.perfiles
         set pin_intentos_fallidos = 0,
             bloqueos_consecutivos = v_p.bloqueos_consecutivos + 1,
             bloqueado_hasta = now() + least(
               interval '24 hours',
               interval '15 minutes' * power(2, least(v_p.bloqueos_consecutivos, 7)))
       where id = v_p.id;
    else
      update kuadra.perfiles set pin_intentos_fallidos = v_n where id = v_p.id;
    end if;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
revoke all on function kuadra.crear_organizacion(text, text, text) from public, anon;
revoke all on function kuadra.mis_contextos() from public, anon;
revoke all on function kuadra.descargar_ruta(uuid) from public, anon;
revoke all on function kuadra.acceso_preparar(text, text) from public, anon, authenticated;
revoke all on function kuadra.acceso_registrar(text, text, boolean) from public, anon, authenticated;
grant execute on function kuadra.crear_organizacion(text, text, text) to authenticated, service_role;
grant execute on function kuadra.mis_contextos() to authenticated, service_role;
grant execute on function kuadra.descargar_ruta(uuid) to authenticated, service_role;
grant execute on function kuadra.acceso_preparar(text, text) to service_role;
grant execute on function kuadra.acceso_registrar(text, text, boolean) to service_role;
