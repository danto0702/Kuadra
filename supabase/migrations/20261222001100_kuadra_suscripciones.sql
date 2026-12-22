-- Kuadra de PascalIA - Etapa 8: planes, suscripciones y plataforma. Solo schema kuadra.
-- Idempotente. Contrato: docs/SUSCRIPCIONES.md. De auth.users solo se LEE (correo y su confirmacion).
--
-- Reglas de fechas
--  * "Hoy" es la fecha local de la organizacion. Se acota a no menos de (fecha UTC - 1): ninguna zona
--    real queda antes, asi una zona inventada en organizaciones.zona_horaria no regala dias.
--  * Un periodo pagado termina un mes (o un año) despues de su inicio, menos un dia. Si el mes de
--    destino no tiene el dia de inicio, termina el ultimo dia de ese mes (31-ene -> 28/29-feb; el
--    siguiente periodo empieza el 1 de marzo y queda alineado al mes calendario, sin seguir corriendose).
--  * Prueba: 14 dias contando el primero (vigente_hasta = inicio + 13). Gracia: 5 dias.

-- ---------------------------------------------------------------------------
-- 1. Tablas
-- ---------------------------------------------------------------------------
create table if not exists kuadra.planes (
  codigo                 text primary key check (codigo ~ '^[a-z0-9_]{2,30}$'),
  nombre                 text not null check (length(btrim(nombre)) > 0),
  descripcion            text not null default '',
  rutas_incluidas        integer not null check (rutas_incluidas between 1 and 10000),
  precio_mensual         bigint not null check (precio_mensual >= 0),
  precio_anual           bigint not null check (precio_anual >= 0),
  precio_ruta_adicional  bigint check (precio_ruta_adicional >= 0),
  soporte_prioritario    boolean not null default false,
  ayuda_inicial          boolean not null default false,
  recomendado            boolean not null default false,
  activo                 boolean not null default true,
  orden                  integer not null default 0
);

insert into kuadra.planes (codigo, nombre, descripcion, rutas_incluidas, precio_mensual, precio_anual,
                           precio_ruta_adicional, soporte_prioritario, ayuda_inicial, recomendado, orden)
values
  ('independiente', 'Independiente', 'Para quien maneja una sola ruta.', 1, 69000, 690000, null, false, false, false, 1),
  ('negocio', 'Negocio', 'Para negocios con varias rutas.', 3, 179000, 1790000, 55000, false, false, true, 2),
  ('crecimiento', 'Crecimiento', 'Para operaciones que están creciendo, con soporte prioritario.', 8, 399000, 3990000,
   50000, true, false, false, 3),
  ('empresa', 'Empresa', 'Con soporte prioritario y ayuda con la carga inicial.', 20, 799000, 7990000,
   40000, true, true, false, 4)
on conflict (codigo) do nothing;

create table if not exists kuadra.suscripciones (
  org_id               uuid primary key references kuadra.organizaciones (id),
  tipo                 text not null check (tipo in ('prueba', 'pagada')),
  plan_codigo          text not null references kuadra.planes (codigo),
  ciclo                text check (ciclo in ('mensual', 'anual')),
  rutas_adicionales    integer not null default 0 check (rutas_adicionales between 0 and 500),
  -- rutas del plan copiadas al pagar o ajustar: editar un plan no cambia lo ya pagado (null en prueba)
  rutas_plan           integer check (rutas_plan >= 1),
  vigente_desde        date not null,
  vigente_hasta        date not null,
  precio_pactado       bigint check (precio_pactado >= 0),
  precio_pactado_hasta date,
  -- plan al que corresponde el precio pactado: en otro plan se cobra el precio de lista
  precio_pactado_plan  text references kuadra.planes (codigo),
  creada_en            timestamptz not null default now(),
  actualizada_en       timestamptz not null default now()
);

create table if not exists kuadra.pagos_suscripcion (
  id                uuid primary key,
  org_id            uuid not null references kuadra.organizaciones (id),
  estado            text not null check (estado in ('reportado', 'confirmado', 'rechazado', 'anulado')),
  monto             bigint not null check (monto >= 0),
  medio             text not null check (length(btrim(medio)) between 1 and 60),
  referencia        text not null default '' check (length(referencia) <= 120),
  plan_codigo       text not null references kuadra.planes (codigo),
  ciclo             text not null check (ciclo in ('mensual', 'anual')),
  rutas_adicionales integer not null default 0 check (rutas_adicionales between 0 and 500),
  reportado_por     uuid,
  reportado_en      timestamptz not null default now(),
  resuelto_por      uuid,
  resuelto_en       timestamptz,
  motivo            text,
  periodo_desde     date,
  periodo_hasta     date,
  anterior          jsonb,
  -- credito descontado por lo no usado y si cambia plan o rutas con periodo vigente
  credito           bigint not null default 0 check (credito >= 0),
  cambio            boolean not null default false,
  -- como estaba la suscripcion al calcular el pago (para no confirmar un credito que ya no aplica)
  base_reporte      jsonb not null default '{}'::jsonb
);
create index if not exists pagos_suscripcion_org_idx on kuadra.pagos_suscripcion (org_id, reportado_en desc);
create unique index if not exists pagos_suscripcion_pendiente_uq on kuadra.pagos_suscripcion (org_id)
  where estado = 'reportado';

create table if not exists kuadra.servicios (
  codigo         text primary key check (codigo ~ '^[a-z0-9_]{2,40}$'),
  nombre         text not null check (length(btrim(nombre)) > 0),
  descripcion    text not null default '',
  disponible     boolean not null default false,
  precio_mensual bigint check (precio_mensual >= 0)
);
insert into kuadra.servicios (codigo, nombre, descripcion, disponible, precio_mensual)
values ('whatsapp_api', 'Recordatorios automáticos por WhatsApp',
        'Envío automático de recordatorios de pago. Todavía no está disponible.', false, null)
on conflict (codigo) do nothing;

create table if not exists kuadra.servicios_org (
  org_id         uuid not null references kuadra.organizaciones (id),
  codigo         text not null references kuadra.servicios (codigo),
  estado         text not null check (estado in ('solicitado', 'activo', 'inactivo')),
  actualizado_en timestamptz not null default now(),
  primary key (org_id, codigo)
);

create table if not exists kuadra.solicitudes (
  id              uuid primary key default gen_random_uuid(),
  creada_en       timestamptz not null default now(),
  persona         text not null check (length(btrim(persona)) between 1 and 120),
  empresa         text not null check (length(btrim(empresa)) between 1 and 120),
  correo          text not null check (correo = lower(correo) and length(correo) <= 254),
  telefono        text not null check (length(telefono) <= 20),
  rutas_estimadas integer check (rutas_estimadas between 1 and 10000),
  plan_interes    text references kuadra.planes (codigo),
  estado          text not null default 'nueva' check (estado in ('nueva', 'enlace_enviado', 'activada', 'descartada')),
  motivo          text,
  ip_hash         text,
  token_hash      text,
  token_vence     timestamptz,
  org_id          uuid references kuadra.organizaciones (id),
  politica_version text not null,
  autorizada_en   timestamptz not null default now()
);
create unique index if not exists solicitudes_token_uq on kuadra.solicitudes (token_hash) where token_hash is not null;
create index if not exists solicitudes_correo_idx on kuadra.solicitudes (correo, creada_en);
create index if not exists solicitudes_estado_idx on kuadra.solicitudes (estado, creada_en desc);

-- Intentos de kuadra-registro por IP (hash) para limitar.
create table if not exists kuadra.intentos_registro (
  id        bigint generated always as identity primary key,
  accion    text not null,
  ip_hash   text not null,
  creado_en timestamptz not null default now()
);
create index if not exists intentos_registro_idx on kuadra.intentos_registro (ip_hash, accion, creado_en);

-- Enlaces para cambiar la contraseña (solo el hash).
create table if not exists kuadra.enlaces_clave (
  id         uuid primary key default gen_random_uuid(),
  perfil_id  uuid not null references kuadra.perfiles (id),
  org_id     uuid not null references kuadra.organizaciones (id),
  token_hash text not null unique,
  token_vence timestamptz not null,
  usado_en   timestamptz,
  creado_en  timestamptz not null default clock_timestamp()
);

create table if not exists kuadra.aceptaciones (
  id          uuid primary key default gen_random_uuid(),
  perfil_id   uuid not null references kuadra.perfiles (id),
  org_id      uuid not null references kuadra.organizaciones (id),
  documento   text not null,
  version     text not null check (length(btrim(version)) between 1 and 40),
  aceptado_en timestamptz not null default now()
);

create table if not exists kuadra.plataforma_ajustes (
  clave text primary key check (clave in ('instrucciones_pago', 'contacto_whatsapp', 'contacto_correo')),
  valor jsonb not null
);

create table if not exists kuadra.plataforma_eventos (
  id        bigint generated always as identity primary key,
  actor     uuid,
  accion    text not null,
  org_id    uuid references kuadra.organizaciones (id),
  datos     jsonb not null default '{}'::jsonb,
  creado_en timestamptz not null default clock_timestamp()
);
create index if not exists plataforma_eventos_org_idx on kuadra.plataforma_eventos (org_id, id desc);

do $$
declare
  t text;
begin
  foreach t in array array['planes', 'suscripciones', 'pagos_suscripcion', 'servicios', 'servicios_org',
                           'solicitudes', 'intentos_registro', 'enlaces_clave', 'aceptaciones',
                           'plataforma_ajustes', 'plataforma_eventos'] loop
    execute format('alter table kuadra.%I enable row level security', t);
    execute format('alter table kuadra.%I force row level security', t);
    execute format('drop policy if exists dueno_migraciones on kuadra.%I', t);
    execute format('create policy dueno_migraciones on kuadra.%I as permissive for all to %I using (true) with check (true)',
                   t, current_user);
    execute format('revoke all on kuadra.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on kuadra.%I to service_role', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Inmutabilidad
-- ---------------------------------------------------------------------------
create or replace function kuadra.pagos_suscripcion_transiciones()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if not ((old.estado = 'reportado' and new.estado in ('confirmado', 'rechazado'))
          or (old.estado = 'confirmado' and new.estado = 'anulado')) then
    raise exception 'El pago de suscripcion no puede pasar de % a %', old.estado, new.estado using errcode = '55000';
  end if;
  return new;
end
$$;

drop trigger if exists proteger_columnas on kuadra.pagos_suscripcion;
create trigger proteger_columnas before update on kuadra.pagos_suscripcion
  for each row execute function kuadra.proteger_columnas(
    'estado,resuelto_por,resuelto_en,motivo,periodo_desde,periodo_hasta,anterior');
alter table kuadra.pagos_suscripcion enable always trigger proteger_columnas;
drop trigger if exists transiciones on kuadra.pagos_suscripcion;
create trigger transiciones before update on kuadra.pagos_suscripcion
  for each row execute function kuadra.pagos_suscripcion_transiciones();
alter table kuadra.pagos_suscripcion enable always trigger transiciones;

do $$
declare
  t text;
begin
  foreach t in array array['pagos_suscripcion', 'planes'] loop
    execute format('drop trigger if exists zz_no_delete on kuadra.%I', t);
    execute format('create trigger zz_no_delete before delete on kuadra.%I
                    for each row execute function kuadra.bloquear_borrado()', t);
    execute format('alter table kuadra.%I enable always trigger zz_no_delete', t);
    execute format('drop trigger if exists zz_no_truncate on kuadra.%I', t);
    execute format('create trigger zz_no_truncate before truncate on kuadra.%I
                    for each statement execute function kuadra.bloquear_borrado()', t);
    execute format('alter table kuadra.%I enable always trigger zz_no_truncate', t);
  end loop;
  foreach t in array array['aceptaciones', 'plataforma_eventos'] loop
    execute format('drop trigger if exists zz_no_modificar on kuadra.%I', t);
    execute format('create trigger zz_no_modificar before update or delete on kuadra.%I
                    for each row execute function kuadra.bloquear_modificacion()', t);
    execute format('alter table kuadra.%I enable always trigger zz_no_modificar', t);
    execute format('drop trigger if exists zz_no_truncate on kuadra.%I', t);
    execute format('create trigger zz_no_truncate before truncate on kuadra.%I
                    for each statement execute function kuadra.bloquear_modificacion()', t);
    execute format('alter table kuadra.%I enable always trigger zz_no_truncate', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Calculo de estado, limites y periodos (internas, sin grants)
-- ---------------------------------------------------------------------------
create or replace function kuadra.hoy_suscripcion(p_zona text)
returns date
language plpgsql stable set search_path = ''
as $$
begin
  return greatest((now() at time zone p_zona)::date, (now() at time zone 'UTC')::date - 1);
exception when others then
  return (now() at time zone 'America/Bogota')::date;
end
$$;

create or replace function kuadra.estado_suscripcion(p_activa boolean, p_tipo text, p_hasta date, p_hoy date)
returns text
language sql immutable set search_path = ''
as $$
  select case
    when not p_activa then 'suspendida'
    when p_hoy <= p_hasta then case when p_tipo = 'prueba' then 'prueba' else 'activa' end
    when p_hoy <= p_hasta + 5 then 'gracia'
    else 'solo_lectura' end
$$;

create or replace function kuadra.fin_periodo(p_desde date, p_ciclo text)
returns date
language sql immutable set search_path = ''
as $$
  select case when extract(day from v.f) < extract(day from p_desde) then v.f else v.f - 1 end
    from (select (p_desde + case p_ciclo when 'anual' then interval '1 year' else interval '1 month' end)::date as f) v
$$;

create or replace function kuadra.limite_rutas(p_tipo text, p_plan text, p_rutas_plan integer, p_adicionales integer)
returns integer
language sql stable security definer set search_path = ''
as $$
  select case when p_tipo = 'prueba' then 20
              else coalesce(p_rutas_plan,
                            (select pl.rutas_incluidas from kuadra.planes pl where pl.codigo = p_plan))
                   + p_adicionales end
$$;

create or replace function kuadra.rutas_activas(p_org uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::integer from kuadra.rutas r where r.org_id = p_org and r.activa
$$;

-- Objeto "suscripcion" comun (sin control de acceso: solo para funciones del servidor).
create or replace function kuadra.suscripcion_interna(p_org uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'org_id', o.id,
    'estado', kuadra.estado_suscripcion(o.activa, s.tipo, s.vigente_hasta, h.hoy),
    'tipo', s.tipo,
    'solo_lectura', h.hoy > s.vigente_hasta + 5,
    'vigente_desde', s.vigente_desde,
    'vigente_hasta', s.vigente_hasta,
    'solo_lectura_desde', s.vigente_hasta + 6,
    'dias_restantes', s.vigente_hasta - h.hoy,
    'plan', jsonb_build_object('codigo', pl.codigo, 'nombre', pl.nombre),
    'ciclo', s.ciclo,
    'rutas_activas', kuadra.rutas_activas(o.id),
    'rutas_limite', kuadra.limite_rutas(s.tipo, s.plan_codigo, s.rutas_plan, s.rutas_adicionales),
    'rutas_adicionales', s.rutas_adicionales)
  from kuadra.organizaciones o
  join kuadra.suscripciones s on s.org_id = o.id
  join kuadra.planes pl on pl.codigo = s.plan_codigo
  cross join lateral (select kuadra.hoy_suscripcion(o.zona_horaria) as hoy) h
  where o.id = p_org
$$;

-- La que usan mis_contextos y descargar_ruta (security invoker): solo miembros activos.
create or replace function kuadra.suscripcion_de(p_org uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select case when kuadra.rol_en(p_org) is not null then kuadra.suscripcion_interna(p_org) end
$$;

-- ---------------------------------------------------------------------------
-- 4. Suscripcion automatica y relleno
-- ---------------------------------------------------------------------------
create or replace function kuadra.crear_suscripcion_prueba()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_hoy date := kuadra.hoy_suscripcion(new.zona_horaria);
begin
  insert into kuadra.suscripciones (org_id, tipo, plan_codigo, vigente_desde, vigente_hasta)
  values (new.id, 'prueba', 'negocio', v_hoy, v_hoy + 13)
  on conflict (org_id) do nothing;
  return null;
end
$$;

drop trigger if exists crear_suscripcion on kuadra.organizaciones;
create trigger crear_suscripcion after insert on kuadra.organizaciones
  for each row execute function kuadra.crear_suscripcion_prueba();
alter table kuadra.organizaciones enable always trigger crear_suscripcion;

-- Las organizaciones que ya existian empiezan su prueba hoy (no quedan bloqueadas al desplegar).
insert into kuadra.suscripciones (org_id, tipo, plan_codigo, vigente_desde, vigente_hasta)
select o.id, 'prueba', 'negocio', h.hoy, h.hoy + 13
  from kuadra.organizaciones o
 cross join lateral (select kuadra.hoy_suscripcion(o.zona_horaria) as hoy) h
on conflict (org_id) do nothing;

-- ---------------------------------------------------------------------------
-- 5. Solo lectura (KU402) y limite de rutas (KU403)
--    Disparadores AFTER por SENTENCIA con tabla de transicion: una sola comprobacion por organizacion
--    y sentencia (no por fila); corren despues de la RLS (no revelan nada a quien no tiene permiso) y
--    un reintento "on conflict do nothing" de algo ya guardado no dispara error.
-- ---------------------------------------------------------------------------
create or replace function kuadra.org_solo_lectura(p_org uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select kuadra.hoy_suscripcion(o.zona_horaria) > s.vigente_hasta + 5
       from kuadra.organizaciones o join kuadra.suscripciones s on s.org_id = o.id
      where o.id = p_org),
    true)
$$;

create or replace function kuadra.exigir_suscripcion_vigente()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from (select distinct f.org_id from filas f) x where kuadra.org_solo_lectura(x.org_id)) then
    raise exception 'La suscripción venció: puedes consultar y exportar, pero no registrar' using errcode = 'KU402';
  end if;
  return null;
end
$$;

-- En solo lectura una ruta solo se puede desactivar (para poder elegir un plan menor): cualquier
-- otro cambio en la misma sentencia se rechaza.
create or replace function kuadra.exigir_suscripcion_rutas()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (
    select 1
      from filas n
      join viejas v on v.id = n.id
     where not (v.activa and not n.activa and to_jsonb(n) - 'activa' = to_jsonb(v) - 'activa')
       and kuadra.org_solo_lectura(n.org_id)) then
    raise exception 'La suscripción venció: puedes consultar y exportar, pero no registrar' using errcode = 'KU402';
  end if;
  return null;
end
$$;

do $$
declare
  t text;
begin
  foreach t in array array['clientes', 'referencias_cliente', 'novedades_cliente', 'plantillas_credito',
                           'creditos', 'cuotas', 'sesiones_caja', 'pagos', 'asignaciones_pago', 'gastos',
                           'movimientos_caja', 'cuenta_cobrador', 'rutas', 'membresias', 'ruta_supervisores'] loop
    execute format('drop trigger if exists aa_suscripcion_ins on kuadra.%I', t);
    execute format('create trigger aa_suscripcion_ins after insert on kuadra.%I
                    referencing new table as filas
                    for each statement execute function kuadra.exigir_suscripcion_vigente()', t);
    execute format('alter table kuadra.%I enable always trigger aa_suscripcion_ins', t);
    execute format('drop trigger if exists aa_suscripcion_upd on kuadra.%I', t);
    -- membresias y supervisores: solo las altas (desactivar personas es seguridad y siempre se puede)
    if t not in ('membresias', 'ruta_supervisores', 'rutas') then
      execute format('create trigger aa_suscripcion_upd after update on kuadra.%I
                      referencing new table as filas
                      for each statement execute function kuadra.exigir_suscripcion_vigente()', t);
      execute format('alter table kuadra.%I enable always trigger aa_suscripcion_upd', t);
    end if;
  end loop;
end
$$;

create trigger aa_suscripcion_upd after update on kuadra.rutas
  referencing old table as viejas new table as filas
  for each statement execute function kuadra.exigir_suscripcion_rutas();
alter table kuadra.rutas enable always trigger aa_suscripcion_upd;

drop trigger if exists aa_suscripcion_del on kuadra.referencias_cliente;
create trigger aa_suscripcion_del after delete on kuadra.referencias_cliente
  referencing old table as filas
  for each statement execute function kuadra.exigir_suscripcion_vigente();
alter table kuadra.referencias_cliente enable always trigger aa_suscripcion_del;

-- Bloquea la fila de la suscripcion (candado por organizacion, el mismo que usan los cambios de plan).
create or replace function kuadra.exigir_limite_rutas(p_org uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_s      kuadra.suscripciones%rowtype;
  v_limite integer;
begin
  select * into v_s from kuadra.suscripciones s where s.org_id = p_org for no key update;
  v_limite := kuadra.limite_rutas(v_s.tipo, v_s.plan_codigo, v_s.rutas_plan, v_s.rutas_adicionales);
  if kuadra.rutas_activas(p_org) > v_limite then
    raise exception 'Tu plan permite % ruta(s) activa(s). Cambia de plan o agrega rutas', v_limite
      using errcode = 'KU403';
  end if;
end
$$;

create or replace function kuadra.limite_rutas_alta()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_org uuid;
begin
  for v_org in select distinct n.org_id from nuevas n where n.activa order by 1 loop
    perform kuadra.exigir_limite_rutas(v_org);
  end loop;
  return null;
end
$$;

create or replace function kuadra.limite_rutas_activar()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_org uuid;
begin
  for v_org in select distinct n.org_id from nuevas n join viejas v on v.id = n.id
                where n.activa and not v.activa order by 1 loop
    perform kuadra.exigir_limite_rutas(v_org);
  end loop;
  return null;
end
$$;

drop trigger if exists bb_limite_rutas_ins on kuadra.rutas;
create trigger bb_limite_rutas_ins after insert on kuadra.rutas
  referencing new table as nuevas
  for each statement execute function kuadra.limite_rutas_alta();
alter table kuadra.rutas enable always trigger bb_limite_rutas_ins;
drop trigger if exists bb_limite_rutas_upd on kuadra.rutas;
create trigger bb_limite_rutas_upd after update on kuadra.rutas
  referencing old table as viejas new table as nuevas
  for each statement execute function kuadra.limite_rutas_activar();
alter table kuadra.rutas enable always trigger bb_limite_rutas_upd;

-- ---------------------------------------------------------------------------
-- Una empresa no puede quedarse sin administrador activo (55000). Solo se mira cuando alguien deja
-- de serlo (crear la empresa no pasa por aqui). El candado por organizacion hace que dos
-- administradores que se desactivan mutuamente a la vez no pasen los dos.
-- ---------------------------------------------------------------------------
create or replace function kuadra.exigir_administrador()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_orgs uuid[];
  v_org  uuid;
begin
  if tg_op = 'DELETE' then
    v_orgs := array(select distinct v.org_id from viejas v where v.rol = 'admin' and v.activo order by 1);
  else
    v_orgs := array(select distinct v.org_id from viejas v join nuevas n on n.id = v.id
                     where v.rol = 'admin' and v.activo and not (n.rol = 'admin' and n.activo) order by 1);
  end if;
  foreach v_org in array v_orgs loop
    perform pg_advisory_xact_lock(hashtextextended('kuadra.administradores:' || v_org::text, 0));
    if not exists (select 1 from kuadra.membresias m where m.org_id = v_org and m.rol = 'admin' and m.activo) then
      raise exception 'La empresa debe tener al menos un administrador activo' using errcode = '55000';
    end if;
  end loop;
  return null;
end
$$;
revoke all on function kuadra.exigir_administrador() from public, anon, authenticated, service_role;

drop trigger if exists bb_administrador_upd on kuadra.membresias;
create trigger bb_administrador_upd after update on kuadra.membresias
  referencing old table as viejas new table as nuevas
  for each statement execute function kuadra.exigir_administrador();
alter table kuadra.membresias enable always trigger bb_administrador_upd;
drop trigger if exists bb_administrador_del on kuadra.membresias;
create trigger bb_administrador_del after delete on kuadra.membresias
  referencing old table as viejas
  for each statement execute function kuadra.exigir_administrador();
alter table kuadra.membresias enable always trigger bb_administrador_del;

-- ---------------------------------------------------------------------------
-- 6. Utilidades internas
-- ---------------------------------------------------------------------------
create or replace function kuadra.exigir_plataforma()
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not kuadra.es_plataforma_admin() then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
end
$$;

create or replace function kuadra.exigir_admin_org(p_org uuid)
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if kuadra.rol_en(p_org) is distinct from 'admin' then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
end
$$;

create or replace function kuadra.evento(p_accion text, p_org uuid, p_datos jsonb default '{}'::jsonb)
returns void
language sql security definer set search_path = ''
as $$
  insert into kuadra.plataforma_eventos (actor, accion, org_id, datos)
  values (auth.uid(), p_accion, p_org, coalesce(p_datos, '{}'::jsonb))
$$;

create or replace function kuadra.hash_token(p_token text)
returns text
language sql immutable set search_path = ''
as $$
  select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
$$;

create or replace function kuadra.correo_confirmado(p_uid uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select lower(u.email::text) from auth.users u where u.id = p_uid and u.email_confirmed_at is not null
$$;

create or replace function kuadra.cuenta_de_correo(p_correo text)
returns text
language sql stable security definer set search_path = ''
as $$
  select case when count(*) = 0 then 'ninguna'
              when bool_or(u.email_confirmed_at is not null) then 'confirmada'
              else 'sin_confirmar' end
    from auth.users u where lower(u.email::text) = p_correo
$$;

create or replace function kuadra.plan_json(p_codigo text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select to_jsonb(p) from kuadra.planes p where p.codigo = p_codigo
$$;

create or replace function kuadra.pago_suscripcion_json(p kuadra.pagos_suscripcion)
returns jsonb
language sql stable set search_path = ''
as $$
  select to_jsonb(p) - 'anterior' - 'base_reporte' - 'reportado_por' - 'resuelto_por'
$$;

create or replace function kuadra.ajustes_interno()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('instrucciones_pago', '', 'contacto_whatsapp', '', 'contacto_correo', '')
         || coalesce((select jsonb_object_agg(a.clave, a.valor) from kuadra.plataforma_ajustes a), '{}'::jsonb)
$$;

-- No se puede pasar a un plan (o a menos rutas adicionales) con mas rutas activas que su limite.
create or replace function kuadra.exigir_cabe_plan(p_org uuid, p_plan text, p_adicionales integer)
returns void
language plpgsql stable security definer set search_path = ''
as $$
declare
  -- con las rutas que tiene el plan hoy, que son las que se copiaran a la suscripcion
  v_limite  integer := kuadra.limite_rutas('pagada', p_plan, null, p_adicionales);
  v_activas integer := kuadra.rutas_activas(p_org);
begin
  if v_activas > v_limite then
    raise exception 'Tienes % rutas activas y ese plan permite %. Desactiva rutas o elige otro plan', v_activas, v_limite
      using errcode = 'KU403';
  end if;
end
$$;

-- Un pago es un "cambio" si la suscripcion esta pagada y vigente y cambia el plan o las rutas
-- adicionales (cambiar solo el ciclo es una renovacion).
create or replace function kuadra.es_cambio(p_org uuid, p_plan text, p_adicionales integer)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select s.tipo = 'pagada' and kuadra.hoy_suscripcion(o.zona_horaria) <= s.vigente_hasta
         and (s.plan_codigo, s.rutas_adicionales) is distinct from (p_plan, p_adicionales)
    from kuadra.suscripciones s join kuadra.organizaciones o on o.id = s.org_id
   where s.org_id = p_org
$$;

-- Lo pagado y no usado: por cada pago confirmado desde el ultimo cambio (incluido), la parte de
-- (monto + credito) que corresponde a los dias que quedan (hoy cuenta). Un periodo no llega mas alla
-- de la vigencia actual ni del inicio de un pago posterior; los dias regalados no suman.
create or replace function kuadra.credito_disponible(p_org uuid)
returns bigint
language sql stable security definer set search_path = ''
as $$
  with x as (
    select p.monto + p.credito as valor, p.periodo_desde, p.periodo_hasta, p.resuelto_en
      from kuadra.pagos_suscripcion p
     where p.org_id = p_org and p.estado = 'confirmado'
       and p.resuelto_en >= coalesce((select max(c.resuelto_en) from kuadra.pagos_suscripcion c
                                       where c.org_id = p_org and c.estado = 'confirmado' and c.cambio),
                                     '-infinity'::timestamptz))
  select coalesce(sum(
           x.valor * greatest(0,
             least(x.periodo_hasta, s.vigente_hasta,
                   coalesce((select min(y.periodo_desde) - 1 from x y where y.resuelto_en > x.resuelto_en),
                            x.periodo_hasta))
             - greatest(x.periodo_desde, kuadra.hoy_suscripcion(o.zona_horaria)) + 1)
           / (x.periodo_hasta - x.periodo_desde + 1)), 0)::bigint
    from x, kuadra.suscripciones s, kuadra.organizaciones o
   where s.org_id = p_org and o.id = p_org
$$;

-- Primer dia del periodo que compra un pago. La usan el calculo de precio y la confirmacion.
create or replace function kuadra.inicio_periodo(p_org uuid, p_cambio boolean)
returns date
language sql stable security definer set search_path = ''
as $$
  select case when not p_cambio and h.hoy <= s.vigente_hasta + 5 then s.vigente_hasta + 1 else h.hoy end
    from kuadra.suscripciones s
    join kuadra.organizaciones o on o.id = s.org_id
   cross join lateral (select kuadra.hoy_suscripcion(o.zona_horaria) as hoy) h
   where s.org_id = p_org
$$;

create or replace function kuadra.base_suscripcion(p_org uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('tipo', s.tipo, 'plan_codigo', s.plan_codigo,
           'rutas_adicionales', s.rutas_adicionales, 'vigente_hasta', s.vigente_hasta,
           'ultimo_pago', (select p.id from kuadra.pagos_suscripcion p
                            where p.org_id = p_org and p.estado = 'confirmado'
                            order by p.resuelto_en desc, p.id limit 1))
    from kuadra.suscripciones s where s.org_id = p_org
$$;

-- Precio de un plan para una organizacion. p_rutas y p_ciclo ya vienen validados aqui.
create or replace function kuadra.precio_interno(p_org uuid, p_plan text, p_ciclo text, p_adicionales integer)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_s     kuadra.suscripciones%rowtype;
  v_p     kuadra.planes%rowtype;
  v_hoy   date;
  v_base  bigint;
  v_adic  bigint := 0;
  v_pact  boolean := false;
  v_n     integer := coalesce(p_adicionales, 0);
  v_cambio  boolean;
  v_credito bigint := 0;
  v_desde   date;
begin
  select * into v_s from kuadra.suscripciones s where s.org_id = p_org;
  if v_s.org_id is null then
    raise exception 'Organizacion no encontrada' using errcode = '22023';
  end if;
  select * into v_p from kuadra.planes pl where pl.codigo = p_plan;
  if v_p.codigo is null or (not v_p.activo and v_p.codigo <> v_s.plan_codigo) then
    raise exception 'El plan no esta disponible' using errcode = '22023';
  end if;
  if p_ciclo is null or p_ciclo not in ('mensual', 'anual') then
    raise exception 'El ciclo debe ser mensual o anual' using errcode = '22023';
  end if;
  if v_n < 0 or v_n > 500 then
    raise exception 'Numero de rutas adicionales no valido' using errcode = '22023';
  end if;
  if v_n > 0 and v_p.precio_ruta_adicional is null then
    raise exception 'El plan % no admite rutas adicionales', v_p.nombre using errcode = '22023';
  end if;
  select kuadra.hoy_suscripcion(o.zona_horaria) into v_hoy from kuadra.organizaciones o where o.id = p_org;
  v_base := case p_ciclo when 'anual' then v_p.precio_anual else v_p.precio_mensual end;
  if v_s.precio_pactado is not null and v_s.precio_pactado_plan = v_p.codigo and v_hoy <= v_s.precio_pactado_hasta then
    v_base := v_s.precio_pactado * case p_ciclo when 'anual' then 10 else 1 end;
    v_pact := true;
  end if;
  if v_n > 0 then
    v_adic := v_n * v_p.precio_ruta_adicional * case p_ciclo when 'anual' then 10 else 1 end;
  end if;
  v_cambio := kuadra.es_cambio(p_org, v_p.codigo, v_n);
  if v_cambio then
    v_credito := kuadra.credito_disponible(p_org);
  end if;
  v_desde := kuadra.inicio_periodo(p_org, v_cambio);
  return jsonb_build_object('total', greatest(v_base + v_adic - v_credito, 0), 'base', v_base,
                            'adicionales', v_adic, 'credito', v_credito, 'cambio', v_cambio, 'pactado', v_pact,
                            'desde', v_desde, 'hasta', kuadra.fin_periodo(v_desde, p_ciclo));
end
$$;

-- Aplica un pago confirmado a la suscripcion (quien llama ya bloqueo la fila de la suscripcion).
create or replace function kuadra.aplicar_pago_suscripcion(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_pg    kuadra.pagos_suscripcion%rowtype;
  v_s     kuadra.suscripciones%rowtype;
  v_hoy   date;
  v_desde date;
  v_hasta date;
begin
  select * into v_pg from kuadra.pagos_suscripcion p where p.id = p_id;
  select * into v_s from kuadra.suscripciones s where s.org_id = v_pg.org_id for no key update;
  -- Si desde el reporte cambio la suscripcion (otro pago, anulacion o ajuste) y hay un cambio de plan
  -- de por medio, el credito guardado puede no existir ya: no se confirma. El paso de los dias no
  -- cuenta: se respeta lo que la persona pago.
  if v_pg.base_reporte is distinct from kuadra.base_suscripcion(v_pg.org_id)
     and (v_pg.cambio or kuadra.es_cambio(v_pg.org_id, v_pg.plan_codigo, v_pg.rutas_adicionales)) then
    raise exception 'La suscripcion cambio desde que se reporto el pago: rechazalo y registralo de nuevo'
      using errcode = '55000';
  end if;
  perform kuadra.exigir_cabe_plan(v_pg.org_id, v_pg.plan_codigo, v_pg.rutas_adicionales);
  select kuadra.hoy_suscripcion(o.zona_horaria) into v_hoy from kuadra.organizaciones o where o.id = v_pg.org_id;
  v_desde := kuadra.inicio_periodo(v_pg.org_id, v_pg.cambio);
  v_hasta := kuadra.fin_periodo(v_desde, v_pg.ciclo);

  update kuadra.pagos_suscripcion
     set estado = 'confirmado', resuelto_por = auth.uid(), resuelto_en = clock_timestamp(),
         periodo_desde = v_desde, periodo_hasta = v_hasta,
         anterior = jsonb_build_object('tipo', v_s.tipo, 'plan_codigo', v_s.plan_codigo, 'ciclo', v_s.ciclo,
                      'rutas_adicionales', v_s.rutas_adicionales, 'rutas_plan', v_s.rutas_plan,
                      'vigente_desde', v_s.vigente_desde, 'vigente_hasta', v_s.vigente_hasta,
                      'precio_pactado', v_s.precio_pactado, 'precio_pactado_hasta', v_s.precio_pactado_hasta,
                      'precio_pactado_plan', v_s.precio_pactado_plan)
   where id = p_id and estado = 'reportado';

  update kuadra.suscripciones
     set tipo = 'pagada', plan_codigo = v_pg.plan_codigo, ciclo = v_pg.ciclo,
         rutas_adicionales = v_pg.rutas_adicionales,
         rutas_plan = (select pl.rutas_incluidas from kuadra.planes pl where pl.codigo = v_pg.plan_codigo),
         vigente_desde = case when v_s.tipo = 'pagada' and v_desde = v_s.vigente_hasta + 1 then v_s.vigente_desde
                              else least(v_desde, v_hoy) end,
         vigente_hasta = v_hasta, actualizada_en = now()
   where org_id = v_pg.org_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Alta de organizaciones: crear_organizacion deja de estar abierta
-- ---------------------------------------------------------------------------
create or replace function kuadra.crear_organizacion_interna(p_uid uuid, p_nombre text, p_usuario text,
                                                             p_nombre_persona text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_org     uuid;
  v_usuario text := lower(btrim(coalesce(p_usuario, '')));
  v_nombre  text := btrim(coalesce(p_nombre, ''));
  v_persona text := btrim(coalesce(p_nombre_persona, ''));
  v_existe  boolean;
begin
  if p_uid is null then
    raise exception 'Se requiere una sesion autenticada' using errcode = '42501';
  end if;
  if v_nombre = '' or length(v_nombre) > 120 then
    raise exception 'El nombre de la organizacion es obligatorio (maximo 120 caracteres)' using errcode = '22023';
  end if;
  -- Serializa por usuario para que el limite no se salte con llamadas concurrentes.
  perform pg_advisory_xact_lock(hashtextextended('kuadra.crear_organizacion:' || p_uid::text, 0));
  if (select count(*) from kuadra.organizaciones o where o.creada_por = p_uid) >= 5 then
    raise exception 'Alcanzaste el limite de 5 organizaciones creadas por usuario' using errcode = '54000';
  end if;

  select exists (select 1 from kuadra.perfiles p where p.id = p_uid) into v_existe;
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
    insert into kuadra.perfiles (id, usuario, nombre) values (p_uid, v_usuario, v_persona);
  end if;

  insert into kuadra.organizaciones (nombre, creada_por) values (v_nombre, p_uid) returning id into v_org;
  insert into kuadra.membresias (org_id, perfil_id, rol) values (v_org, p_uid, 'admin');

  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_org, p_uid, 'crear_organizacion', 'organizaciones', v_org,
          jsonb_build_object('perfil_nuevo', not v_existe));
  return v_org;
end
$$;

create or replace function kuadra.crear_organizacion(p_nombre text, p_usuario text, p_nombre_persona text)
returns uuid
language sql security definer set search_path = ''
as $$ select kuadra.crear_organizacion_interna(auth.uid(), p_nombre, p_usuario, p_nombre_persona) $$;

-- Nucleo de la activacion. La fila de la solicitud se bloquea: dos activaciones a la vez dejan una sola.
create or replace function kuadra.activar_interna(p_token_hash text, p_uid uuid, p_usuario text, p_persona text,
                                                  p_version_terminos text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_sol kuadra.solicitudes%rowtype;
  v_org uuid;
begin
  if p_uid is null then
    raise exception 'Se requiere una sesion autenticada' using errcode = '42501';
  end if;
  if btrim(coalesce(p_version_terminos, '')) = '' then
    raise exception 'Debes aceptar los terminos' using errcode = '22023';
  end if;
  select * into v_sol from kuadra.solicitudes s
   where s.token_hash = p_token_hash and s.estado = 'enlace_enviado' and s.token_vence > now()
     for update;
  if v_sol.id is null then
    raise exception 'El enlace no es valido o ya vencio' using errcode = 'P0002';
  end if;
  if kuadra.correo_confirmado(p_uid) is distinct from v_sol.correo then
    raise exception 'El enlace es para otro correo o tu correo no esta confirmado' using errcode = '42501';
  end if;

  v_org := kuadra.crear_organizacion_interna(p_uid, v_sol.empresa, p_usuario, p_persona);
  update kuadra.suscripciones s set plan_codigo = v_sol.plan_interes, actualizada_en = now()
   where s.org_id = v_org
     and exists (select 1 from kuadra.planes pl where pl.codigo = v_sol.plan_interes and pl.activo);
  insert into kuadra.aceptaciones (perfil_id, org_id, documento, version)
  values (p_uid, v_org, 'terminos', btrim(p_version_terminos));
  update kuadra.solicitudes set estado = 'activada', org_id = v_org, token_hash = null, token_vence = null
   where id = v_sol.id;
  insert into kuadra.plataforma_eventos (actor, accion, org_id, datos)
  values (p_uid, 'activar_solicitud', v_org, jsonb_build_object('solicitud_id', v_sol.id));
  return v_org;
end
$$;

create or replace function kuadra.activar_solicitud(p_token text, p_usuario text, p_persona text,
                                                    p_version_terminos text)
returns uuid
language sql security definer set search_path = ''
as $$ select kuadra.activar_interna(kuadra.hash_token(p_token), auth.uid(), p_usuario, p_persona, p_version_terminos) $$;

-- ---------------------------------------------------------------------------
-- 8. Empresa
-- ---------------------------------------------------------------------------
create or replace function kuadra.mi_suscripcion(p_org_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_s kuadra.suscripciones%rowtype;
begin
  perform kuadra.exigir_admin_org(p_org_id);
  select * into v_s from kuadra.suscripciones s where s.org_id = p_org_id;
  return jsonb_build_object(
    'suscripcion', kuadra.suscripcion_interna(p_org_id),
    'planes', (select coalesce(jsonb_agg(to_jsonb(pl) order by pl.orden, pl.codigo), '[]'::jsonb)
                 from kuadra.planes pl where pl.activo or pl.codigo = v_s.plan_codigo),
    'pagos', (select coalesce(jsonb_agg(kuadra.pago_suscripcion_json(x) order by x.reportado_en desc, x.id), '[]'::jsonb)
                from (select * from kuadra.pagos_suscripcion p where p.org_id = p_org_id
                       order by p.reportado_en desc, p.id limit 24) x),
    'servicios', (select coalesce(jsonb_agg(jsonb_build_object(
                    'codigo', sv.codigo, 'nombre', sv.nombre, 'descripcion', sv.descripcion,
                    'disponible', sv.disponible, 'precio_mensual', sv.precio_mensual, 'estado', so.estado)
                    order by sv.codigo), '[]'::jsonb)
                  from kuadra.servicios sv
                  left join kuadra.servicios_org so on so.codigo = sv.codigo and so.org_id = p_org_id),
    'ajustes', kuadra.ajustes_interno(),
    'precio_pactado', v_s.precio_pactado,
    'precio_pactado_hasta', v_s.precio_pactado_hasta);
end
$$;

create or replace function kuadra.calcular_precio(p_org_id uuid, p_plan text, p_ciclo text,
                                                  p_rutas_adicionales integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (kuadra.es_plataforma_admin() or coalesce(kuadra.rol_en(p_org_id) = 'admin', false)) then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  return kuadra.precio_interno(p_org_id, p_plan, p_ciclo, p_rutas_adicionales) - 'cambio';
end
$$;

create or replace function kuadra.reportar_pago_suscripcion(p jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id     uuid := (p ->> 'id')::uuid;
  v_org    uuid := (p ->> 'org_id')::uuid;
  v_plan   text := p ->> 'plan';
  v_ciclo  text := p ->> 'ciclo';
  v_adic   integer := coalesce((p ->> 'rutas_adicionales')::integer, 0);
  v_medio  text := btrim(coalesce(p ->> 'medio', ''));
  v_ref    text := btrim(coalesce(p ->> 'referencia', ''));
  v_previo kuadra.pagos_suscripcion%rowtype;
  v_precio jsonb;
begin
  perform kuadra.exigir_admin_org(v_org);
  if v_id is null then
    raise exception 'Falta el identificador del pago' using errcode = '22023';
  end if;
  perform 1 from kuadra.suscripciones s where s.org_id = v_org for no key update;

  select * into v_previo from kuadra.pagos_suscripcion x where x.id = v_id;
  if v_previo.id is not null then
    if v_previo.org_id = v_org and v_previo.plan_codigo = v_plan and v_previo.ciclo = v_ciclo
       and v_previo.rutas_adicionales = v_adic and v_previo.medio = v_medio and v_previo.referencia = v_ref then
      return v_id;
    end if;
    raise exception 'Ya existe un pago con ese identificador y datos distintos' using errcode = '23505';
  end if;
  if length(v_medio) not between 1 and 60 or length(v_ref) not between 1 and 120 then
    raise exception 'Indica el medio de pago y la referencia' using errcode = '22023';
  end if;
  if exists (select 1 from kuadra.planes pl where pl.codigo = v_plan and not pl.activo)
     and v_plan is distinct from (select s.plan_codigo from kuadra.suscripciones s where s.org_id = v_org) then
    raise exception 'El plan no esta disponible' using errcode = '22023';
  end if;
  if exists (select 1 from kuadra.pagos_suscripcion x where x.org_id = v_org and x.estado = 'reportado') then
    raise exception 'Ya tienes un pago por confirmar' using errcode = '55000';
  end if;
  v_precio := kuadra.precio_interno(v_org, v_plan, v_ciclo, v_adic);
  perform kuadra.exigir_cabe_plan(v_org, v_plan, v_adic);
  if (v_precio -> 'cambio')::boolean
     and (v_precio ->> 'credito')::bigint >= (v_precio ->> 'base')::bigint + (v_precio ->> 'adicionales')::bigint then
    raise exception 'Escríbenos para hacer este cambio' using errcode = '55000';
  end if;

  insert into kuadra.pagos_suscripcion (id, org_id, estado, monto, medio, referencia, plan_codigo, ciclo,
                                        rutas_adicionales, reportado_por, reportado_en, credito, cambio, base_reporte)
  values (v_id, v_org, 'reportado', (v_precio ->> 'total')::bigint, v_medio, v_ref, v_plan, v_ciclo, v_adic,
          auth.uid(), clock_timestamp(), (v_precio ->> 'credito')::bigint, (v_precio -> 'cambio')::boolean,
          kuadra.base_suscripcion(v_org));
  return v_id;
end
$$;

create or replace function kuadra.solicitar_servicio(p_org_id uuid, p_codigo text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform kuadra.exigir_admin_org(p_org_id);
  if not exists (select 1 from kuadra.servicios s where s.codigo = p_codigo and s.disponible) then
    raise exception 'Ese servicio todavia no esta disponible' using errcode = '22023';
  end if;
  insert into kuadra.servicios_org (org_id, codigo, estado) values (p_org_id, p_codigo, 'solicitado')
  on conflict (org_id, codigo) do update set estado = 'solicitado', actualizado_en = now()
    where kuadra.servicios_org.estado = 'inactivo';
end
$$;

-- ---------------------------------------------------------------------------
-- 9. Plataforma. Ninguna devuelve clientes, creditos, saldos ni recaudos.
-- ---------------------------------------------------------------------------
-- Fila de una organizacion para la plataforma (interna).
create or replace function kuadra.plataforma_fila(p_org uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'suscripcion', kuadra.suscripcion_interna(o.id),
    'nombre', o.nombre,
    'creada_en', o.creada_en,
    'admin_nombre', coalesce(
       (select pf.nombre from kuadra.perfiles pf where pf.id = o.creada_por),
       (select pf.nombre from kuadra.membresias m join kuadra.perfiles pf on pf.id = m.perfil_id
         where m.org_id = o.id and m.rol = 'admin' and m.activo order by m.creada_en, m.id limit 1)),
    'admin_correo', kuadra.correo_confirmado(o.creada_por),
    'usuarios', (select count(*) from kuadra.membresias m where m.org_id = o.id and m.activo),
    'ultima_actividad', (select a.creado_en from kuadra.auditoria a where a.org_id = o.id
                          order by a.secuencia desc limit 1))
  from kuadra.organizaciones o
  where o.id = p_org
$$;

create or replace function kuadra.plataforma_resumen()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_mes  timestamptz := date_trunc('month', now() at time zone 'America/Bogota') at time zone 'America/Bogota';
  v_orgs jsonb;
  v_v7   bigint;
  v_mrr  bigint;
begin
  perform kuadra.exigir_plataforma();
  with e as (
    select o.id, s.tipo, s.vigente_hasta - h.hoy as dias,
           kuadra.estado_suscripcion(o.activa, s.tipo, s.vigente_hasta, h.hoy) as estado
      from kuadra.organizaciones o
      join kuadra.suscripciones s on s.org_id = o.id
     cross join lateral (select kuadra.hoy_suscripcion(o.zona_horaria) as hoy) h)
  select jsonb_build_object(
           'prueba', count(*) filter (where e.estado = 'prueba'),
           'activa', count(*) filter (where e.estado = 'activa'),
           'gracia', count(*) filter (where e.estado = 'gracia'),
           'solo_lectura', count(*) filter (where e.estado = 'solo_lectura'),
           'suspendida', count(*) filter (where e.estado = 'suspendida')),
         count(*) filter (where e.estado in ('prueba', 'activa') and e.dias <= 7),
         -- ingreso recurrente mensual: ultimo pago confirmado de cada empresa al dia (anual / 12, hacia abajo)
         coalesce(sum((select v.valor / case p.ciclo when 'anual' then 12 else 1 end
                         from kuadra.pagos_suscripcion p
                         join kuadra.planes pl on pl.codigo = p.plan_codigo
                        cross join lateral (
                          select case when not p.cambio then p.monto
                                      else least(p.monto + p.credito,
                                             case p.ciclo when 'anual' then pl.precio_anual else pl.precio_mensual end
                                             + p.rutas_adicionales * coalesce(pl.precio_ruta_adicional, 0)
                                               * case p.ciclo when 'anual' then 10 else 1 end) end as valor) v
                        where p.org_id = e.id and p.estado = 'confirmado'
                        order by p.resuelto_en desc, p.id limit 1))
                  filter (where e.tipo = 'pagada' and e.estado in ('activa', 'gracia')), 0)::bigint
    into v_orgs, v_v7, v_mrr
    from e;
  return jsonb_build_object(
    'organizaciones', v_orgs,
    'solicitudes_nuevas', (select count(*) from kuadra.solicitudes s where s.estado = 'nueva'),
    'pagos_por_confirmar', (select count(*) from kuadra.pagos_suscripcion p where p.estado = 'reportado'),
    'vencen_7_dias', v_v7,
    'ingreso_mes', (select coalesce(sum(p.monto), 0)::bigint from kuadra.pagos_suscripcion p
                     where p.estado = 'confirmado' and p.resuelto_en >= v_mes),
    'mensual_recurrente', v_mrr);
end
$$;

create or replace function kuadra.plataforma_organizaciones(
  p_busqueda text default null, p_estado text default null, p_limite integer default 50, p_despues uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_lim   integer := least(greatest(coalesce(p_limite, 50), 1), 200);
  v_q     text := nullif(lower(btrim(coalesce(p_busqueda, ''))), '');
  v_ids   uuid[];
  v_filas jsonb;
begin
  perform kuadra.exigir_plataforma();
  v_ids := array(
    select o.id
      from kuadra.organizaciones o
      join kuadra.suscripciones s on s.org_id = o.id
     where (p_despues is null
            or (o.creada_en, o.id) < (select c.creada_en, c.id from kuadra.organizaciones c where c.id = p_despues))
       and (p_estado is null
            or kuadra.estado_suscripcion(o.activa, s.tipo, s.vigente_hasta, kuadra.hoy_suscripcion(o.zona_horaria))
               = p_estado)
       and (v_q is null
            or position(v_q in lower(o.nombre)) > 0
            or position(v_q in coalesce(kuadra.correo_confirmado(o.creada_por), '')) > 0
            or exists (select 1 from kuadra.perfiles pf where pf.id = o.creada_por and position(v_q in lower(pf.nombre)) > 0))
     order by o.creada_en desc, o.id desc
     limit v_lim + 1);
  select coalesce(jsonb_agg(kuadra.plataforma_fila(x.id) order by x.n), '[]'::jsonb) into v_filas
    from unnest(v_ids[1:v_lim]) with ordinality x(id, n);
  return jsonb_build_object('filas', v_filas,
                            'siguiente', case when cardinality(v_ids) > v_lim then v_ids[v_lim] end);
end
$$;

create or replace function kuadra.plataforma_organizacion(p_org_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_fila jsonb;
begin
  perform kuadra.exigir_plataforma();
  v_fila := kuadra.plataforma_fila(p_org_id);
  if v_fila is null then
    raise exception 'Organizacion no encontrada' using errcode = '22023';
  end if;
  return v_fila || jsonb_build_object(
    'pagos', (select coalesce(jsonb_agg(to_jsonb(p) - 'anterior' - 'base_reporte' order by p.reportado_en desc, p.id), '[]'::jsonb)
                from kuadra.pagos_suscripcion p where p.org_id = p_org_id),
    'servicios', (select coalesce(jsonb_agg(jsonb_build_object(
                    'codigo', sv.codigo, 'nombre', sv.nombre, 'disponible', sv.disponible,
                    'precio_mensual', sv.precio_mensual, 'estado', so.estado) order by sv.codigo), '[]'::jsonb)
                  from kuadra.servicios sv
                  left join kuadra.servicios_org so on so.codigo = sv.codigo and so.org_id = p_org_id),
    'eventos', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc), '[]'::jsonb)
                  from (select * from kuadra.plataforma_eventos e where e.org_id = p_org_id
                         order by e.id desc limit 100) x),
    'precio_pactado', (select s.precio_pactado from kuadra.suscripciones s where s.org_id = p_org_id),
    'precio_pactado_hasta', (select s.precio_pactado_hasta from kuadra.suscripciones s where s.org_id = p_org_id));
end
$$;

create or replace function kuadra.plataforma_pagos(p_estado text default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform kuadra.exigir_plataforma();
  return (select coalesce(jsonb_agg(x.j order by x.reportado_en desc, x.id), '[]'::jsonb)
            from (select to_jsonb(p) - 'anterior' - 'base_reporte' || jsonb_build_object('org_nombre', o.nombre) as j,
                         p.reportado_en, p.id
                    from kuadra.pagos_suscripcion p
                    join kuadra.organizaciones o on o.id = p.org_id
                   where p_estado is null or p.estado = p_estado
                   order by p.reportado_en desc, p.id limit 500) x);
end
$$;

create or replace function kuadra.plataforma_registrar_pago(p jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id     uuid := (p ->> 'id')::uuid;
  v_org    uuid := (p ->> 'org_id')::uuid;
  v_plan   text := p ->> 'plan';
  v_ciclo  text := p ->> 'ciclo';
  v_adic   integer := coalesce((p ->> 'rutas_adicionales')::integer, 0);
  v_medio  text := btrim(coalesce(p ->> 'medio', ''));
  v_ref    text := btrim(coalesce(p ->> 'referencia', ''));
  v_motivo text := nullif(btrim(coalesce(p ->> 'motivo', '')), '');
  v_monto  bigint;
  v_previo kuadra.pagos_suscripcion%rowtype;
  v_precio jsonb;
begin
  perform kuadra.exigir_plataforma();
  if v_id is null or v_org is null or coalesce(p ->> 'monto', '') !~ '^[0-9]{1,12}$' then
    raise exception 'Faltan datos: id, org_id y monto (pesos enteros)' using errcode = '22023';
  end if;
  v_monto := (p ->> 'monto')::bigint;
  perform 1 from kuadra.suscripciones s where s.org_id = v_org for no key update;
  if not found then
    raise exception 'Organizacion no encontrada' using errcode = '22023';
  end if;
  select * into v_previo from kuadra.pagos_suscripcion x where x.id = v_id;
  if v_previo.id is not null then
    if v_previo.org_id = v_org and v_previo.plan_codigo = v_plan and v_previo.ciclo = v_ciclo
       and v_previo.rutas_adicionales = v_adic and v_previo.monto = v_monto then
      return v_id;
    end if;
    raise exception 'Ya existe un pago con ese identificador y datos distintos' using errcode = '23505';
  end if;
  if length(v_medio) not between 1 and 60 or length(v_ref) > 120 then
    raise exception 'Indica el medio de pago' using errcode = '22023';
  end if;
  v_precio := kuadra.precio_interno(v_org, v_plan, v_ciclo, v_adic);
  if v_monto <> (v_precio ->> 'total')::bigint and v_motivo is null then
    raise exception 'El monto es distinto del calculado (%): indica el motivo', v_precio ->> 'total'
      using errcode = '22023';
  end if;
  insert into kuadra.pagos_suscripcion (id, org_id, estado, monto, medio, referencia, plan_codigo, ciclo,
                                        rutas_adicionales, reportado_por, reportado_en, motivo, credito, cambio,
                                        base_reporte)
  values (v_id, v_org, 'reportado', v_monto, v_medio, v_ref, v_plan, v_ciclo, v_adic, auth.uid(),
          clock_timestamp(), v_motivo, (v_precio ->> 'credito')::bigint, (v_precio -> 'cambio')::boolean,
          kuadra.base_suscripcion(v_org))
  on conflict (org_id) where estado = 'reportado' do nothing;
  if not found then
    raise exception 'La empresa tiene un pago por confirmar: confirmalo o rechazalo primero' using errcode = '55000';
  end if;
  perform kuadra.aplicar_pago_suscripcion(v_id);
  perform kuadra.evento('registrar_pago', v_org, jsonb_build_object('pago_id', v_id, 'monto', v_monto));
  return v_id;
end
$$;

create or replace function kuadra.plataforma_resolver_pago(p_id uuid, p_accion text, p_motivo text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_org    uuid;
  v_pg     kuadra.pagos_suscripcion%rowtype;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  perform kuadra.exigir_plataforma();
  if p_accion is null or p_accion not in ('confirmar', 'rechazar', 'anular') then
    raise exception 'La accion debe ser confirmar, rechazar o anular' using errcode = '22023';
  end if;
  select x.org_id into v_org from kuadra.pagos_suscripcion x where x.id = p_id;
  if v_org is null then
    raise exception 'Pago no encontrado' using errcode = '22023';
  end if;
  -- Mismo candado que reportar y registrar; el pago se relee despues de tenerlo.
  perform 1 from kuadra.suscripciones s where s.org_id = v_org for no key update;
  select * into v_pg from kuadra.pagos_suscripcion x where x.id = p_id for update;

  if p_accion = 'confirmar' then
    if v_pg.estado <> 'reportado' then
      raise exception 'Solo se confirma un pago reportado (estado actual: %)', v_pg.estado using errcode = '55000';
    end if;
    perform kuadra.aplicar_pago_suscripcion(p_id);
  elsif p_accion = 'rechazar' then
    if v_pg.estado <> 'reportado' then
      raise exception 'Solo se rechaza un pago reportado (estado actual: %)', v_pg.estado using errcode = '55000';
    end if;
    if v_motivo is null then
      raise exception 'El motivo es obligatorio' using errcode = '22023';
    end if;
    update kuadra.pagos_suscripcion
       set estado = 'rechazado', motivo = v_motivo, resuelto_por = auth.uid(), resuelto_en = clock_timestamp()
     where id = p_id;
  else
    if v_pg.estado <> 'confirmado' then
      raise exception 'Solo se anula un pago confirmado (estado actual: %)', v_pg.estado using errcode = '55000';
    end if;
    if v_motivo is null then
      raise exception 'El motivo es obligatorio' using errcode = '22023';
    end if;
    if exists (select 1 from kuadra.pagos_suscripcion x
                where x.org_id = v_org and x.estado = 'confirmado' and x.resuelto_en > v_pg.resuelto_en) then
      raise exception 'Solo se puede anular el ultimo pago confirmado' using errcode = '55000';
    end if;
    update kuadra.pagos_suscripcion
       set estado = 'anulado', motivo = v_motivo, resuelto_por = auth.uid(), resuelto_en = clock_timestamp()
     where id = p_id;
    update kuadra.suscripciones
       set tipo = v_pg.anterior ->> 'tipo', plan_codigo = v_pg.anterior ->> 'plan_codigo',
           ciclo = v_pg.anterior ->> 'ciclo',
           rutas_adicionales = (v_pg.anterior ->> 'rutas_adicionales')::integer,
           rutas_plan = (v_pg.anterior ->> 'rutas_plan')::integer,
           vigente_desde = (v_pg.anterior ->> 'vigente_desde')::date,
           vigente_hasta = (v_pg.anterior ->> 'vigente_hasta')::date,
           actualizada_en = now()
     where org_id = v_org;
  end if;
  perform kuadra.evento(p_accion || '_pago', v_org, jsonb_build_object('pago_id', p_id, 'motivo', v_motivo));
end
$$;

create or replace function kuadra.plataforma_ajustar_suscripcion(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_org    uuid := (p ->> 'org_id')::uuid;
  v_motivo text := nullif(btrim(coalesce(p ->> 'motivo', '')), '');
  v_s      kuadra.suscripciones%rowtype;
  v_n      kuadra.suscripciones%rowtype;
  v_pl     kuadra.planes%rowtype;
begin
  perform kuadra.exigir_plataforma();
  if v_motivo is null then
    raise exception 'El motivo es obligatorio' using errcode = '22023';
  end if;
  select * into v_s from kuadra.suscripciones s where s.org_id = v_org for no key update;
  if v_s.org_id is null then
    raise exception 'Organizacion no encontrada' using errcode = '22023';
  end if;
  v_n := v_s;
  v_n.plan_codigo := coalesce(p ->> 'plan', v_s.plan_codigo);
  v_n.rutas_adicionales := coalesce((p ->> 'rutas_adicionales')::integer, v_s.rutas_adicionales);
  v_n.vigente_hasta := coalesce((p ->> 'vigente_hasta')::date, v_s.vigente_hasta);
  select * into v_pl from kuadra.planes pl where pl.codigo = v_n.plan_codigo;
  if v_pl.codigo is null or (not v_pl.activo and v_pl.codigo <> v_s.plan_codigo) then
    raise exception 'El plan no esta disponible' using errcode = '22023';
  end if;
  if v_n.rutas_adicionales < 0 or v_n.rutas_adicionales > 500
     or (v_n.rutas_adicionales > 0 and v_pl.precio_ruta_adicional is null) then
    raise exception 'El plan % no admite esas rutas adicionales', v_pl.nombre using errcode = '22023';
  end if;
  if p ? 'precio_pactado' or p ? 'precio_pactado_hasta' then
    v_n.precio_pactado := (p ->> 'precio_pactado')::bigint;
    v_n.precio_pactado_hasta := (p ->> 'precio_pactado_hasta')::date;
    if (v_n.precio_pactado is null) <> (v_n.precio_pactado_hasta is null) then
      raise exception 'El precio pactado necesita valor y fecha limite' using errcode = '22023';
    end if;
    v_n.precio_pactado_plan := case when v_n.precio_pactado is not null then v_n.plan_codigo end;
  end if;
  if v_n.plan_codigo <> v_s.plan_codigo then
    v_n.rutas_plan := v_pl.rutas_incluidas;
  end if;
  if v_s.tipo = 'pagada'
     and (v_n.plan_codigo, v_n.rutas_adicionales) is distinct from (v_s.plan_codigo, v_s.rutas_adicionales)
     and kuadra.rutas_activas(v_org)
         > kuadra.limite_rutas('pagada', v_n.plan_codigo, v_n.rutas_plan, v_n.rutas_adicionales) then
    raise exception 'La empresa tiene mas rutas activas de las que permite ese cambio' using errcode = 'KU403';
  end if;
  update kuadra.suscripciones
     set plan_codigo = v_n.plan_codigo, rutas_adicionales = v_n.rutas_adicionales, rutas_plan = v_n.rutas_plan,
         vigente_hasta = v_n.vigente_hasta, vigente_desde = least(v_s.vigente_desde, v_n.vigente_hasta),
         precio_pactado = v_n.precio_pactado, precio_pactado_hasta = v_n.precio_pactado_hasta,
         precio_pactado_plan = v_n.precio_pactado_plan, actualizada_en = now()
   where org_id = v_org;
  perform kuadra.evento('ajustar_suscripcion', v_org,
                        jsonb_build_object('cambios', p - 'org_id' - 'motivo', 'motivo', v_motivo,
                                           'antes', to_jsonb(v_s)));
  return kuadra.suscripcion_interna(v_org);
end
$$;

create or replace function kuadra.plataforma_suspender(p_org_id uuid, p_suspender boolean, p_motivo text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  perform kuadra.exigir_plataforma();
  if p_suspender is null or v_motivo is null then
    raise exception 'El motivo es obligatorio' using errcode = '22023';
  end if;
  update kuadra.organizaciones set activa = not p_suspender where id = p_org_id;
  if not found then
    raise exception 'Organizacion no encontrada' using errcode = '22023';
  end if;
  perform kuadra.evento(case when p_suspender then 'suspender' else 'reactivar' end, p_org_id,
                        jsonb_build_object('motivo', v_motivo));
  return kuadra.suscripcion_interna(p_org_id);
end
$$;

create or replace function kuadra.plataforma_planes()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform kuadra.exigir_plataforma();
  return (select coalesce(jsonb_agg(to_jsonb(p) order by p.orden, p.codigo), '[]'::jsonb) from kuadra.planes p);
end
$$;

-- Crea o edita un plan; al editar, las claves ausentes conservan su valor.
create or replace function kuadra.plataforma_guardar_plan(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_codigo text := p ->> 'codigo';
  v_base   jsonb;
  v_n      kuadra.planes%rowtype;
begin
  perform kuadra.exigir_plataforma();
  if coalesce(v_codigo, '') !~ '^[a-z0-9_]{2,30}$' then
    raise exception 'Codigo de plan no valido' using errcode = '22023';
  end if;
  v_base := coalesce(kuadra.plan_json(v_codigo),
    jsonb_build_object('descripcion', '', 'soporte_prioritario', false, 'ayuda_inicial', false,
                       'recomendado', false, 'activo', true, 'orden', 0));
  v_n := jsonb_populate_record(null::kuadra.planes, v_base || p);
  if v_n.nombre is null or v_n.rutas_incluidas is null or v_n.precio_mensual is null or v_n.precio_anual is null then
    raise exception 'Faltan datos del plan: nombre, rutas_incluidas, precio_mensual y precio_anual'
      using errcode = '22023';
  end if;
  if v_n.recomendado then
    update kuadra.planes set recomendado = false where recomendado and codigo <> v_codigo;
  end if;
  insert into kuadra.planes values (v_n.*)
  on conflict (codigo) do update set
    nombre = excluded.nombre, descripcion = excluded.descripcion, rutas_incluidas = excluded.rutas_incluidas,
    precio_mensual = excluded.precio_mensual, precio_anual = excluded.precio_anual,
    precio_ruta_adicional = excluded.precio_ruta_adicional, soporte_prioritario = excluded.soporte_prioritario,
    ayuda_inicial = excluded.ayuda_inicial, recomendado = excluded.recomendado, activo = excluded.activo,
    orden = excluded.orden;
  perform kuadra.evento('guardar_plan', null, p);
  return kuadra.plan_json(v_codigo);
end
$$;

create or replace function kuadra.plataforma_servicio(p_org_id uuid, p_codigo text, p_estado text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform kuadra.exigir_plataforma();
  if p_estado is null or p_estado not in ('solicitado', 'activo', 'inactivo')
     or not exists (select 1 from kuadra.servicios s where s.codigo = p_codigo)
     or not exists (select 1 from kuadra.organizaciones o where o.id = p_org_id) then
    raise exception 'Organizacion, servicio o estado no validos' using errcode = '22023';
  end if;
  insert into kuadra.servicios_org (org_id, codigo, estado) values (p_org_id, p_codigo, p_estado)
  on conflict (org_id, codigo) do update set estado = excluded.estado, actualizado_en = now();
  perform kuadra.evento('servicio', p_org_id, jsonb_build_object('codigo', p_codigo, 'estado', p_estado));
end
$$;

create or replace function kuadra.plataforma_guardar_servicio(p jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_codigo text := p ->> 'codigo';
  v_n      kuadra.servicios%rowtype;
begin
  perform kuadra.exigir_plataforma();
  if coalesce(v_codigo, '') !~ '^[a-z0-9_]{2,40}$' then
    raise exception 'Codigo de servicio no valido' using errcode = '22023';
  end if;
  v_n := jsonb_populate_record(null::kuadra.servicios,
    coalesce((select to_jsonb(s) from kuadra.servicios s where s.codigo = v_codigo),
             jsonb_build_object('descripcion', '', 'disponible', false)) || p);
  if v_n.nombre is null then
    raise exception 'El nombre del servicio es obligatorio' using errcode = '22023';
  end if;
  insert into kuadra.servicios values (v_n.*)
  on conflict (codigo) do update set nombre = excluded.nombre, descripcion = excluded.descripcion,
    disponible = excluded.disponible, precio_mensual = excluded.precio_mensual;
  perform kuadra.evento('guardar_servicio', null, p);
end
$$;

create or replace function kuadra.plataforma_solicitudes(p_estado text default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform kuadra.exigir_plataforma();
  return (select coalesce(jsonb_agg(x.j order by x.creada_en desc, x.id), '[]'::jsonb)
            from (select to_jsonb(s) - 'token_hash' - 'ip_hash'
                         || jsonb_build_object('cuenta', kuadra.cuenta_de_correo(s.correo)) as j, s.creada_en, s.id
                    from kuadra.solicitudes s
                   where p_estado is null or s.estado = p_estado
                   order by s.creada_en desc, s.id limit 500) x);
end
$$;

create or replace function kuadra.plataforma_descartar_solicitud(p_id uuid, p_motivo text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  perform kuadra.exigir_plataforma();
  if v_motivo is null then
    raise exception 'El motivo es obligatorio' using errcode = '22023';
  end if;
  update kuadra.solicitudes set estado = 'descartada', motivo = v_motivo, token_hash = null, token_vence = null
   where id = p_id and estado in ('nueva', 'enlace_enviado');
  if not found then
    raise exception 'La solicitud no existe o ya fue resuelta' using errcode = '55000';
  end if;
  perform kuadra.evento('descartar_solicitud', null, jsonb_build_object('solicitud_id', p_id, 'motivo', v_motivo));
end
$$;

create or replace function kuadra.plataforma_ajustes_ver()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform kuadra.exigir_plataforma();
  return kuadra.ajustes_interno();
end
$$;

create or replace function kuadra.plataforma_guardar_ajustes(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform kuadra.exigir_plataforma();
  if p is null or jsonb_typeof(p) <> 'object'
     or exists (select 1 from jsonb_each(p) e
                 where e.key not in ('instrucciones_pago', 'contacto_whatsapp', 'contacto_correo')
                    or jsonb_typeof(e.value) <> 'string' or length(e.value #>> '{}') > 2000) then
    raise exception 'Ajustes no validos' using errcode = '22023';
  end if;
  insert into kuadra.plataforma_ajustes (clave, valor)
  select e.key, e.value from jsonb_each(p) e
  on conflict (clave) do update set valor = excluded.valor;
  perform kuadra.evento('guardar_ajustes', null, p);
  return kuadra.ajustes_interno();
end
$$;

-- ---------------------------------------------------------------------------
-- 10. Funciones de la funcion kuadra-registro (solo service_role)
-- ---------------------------------------------------------------------------
-- Registra el intento y dice si la IP supero el limite de esa accion.
create or replace function kuadra.registro_limitar(p_accion text, p_ip_hash text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_max     integer;
  v_ventana interval := interval '10 minutes';
  v_n       bigint;
begin
  case p_accion
    when 'solicitar' then v_max := 20; v_ventana := interval '24 hours';
    when 'consultar' then v_max := 30;
    when 'activar' then v_max := 10;
    when 'cambiar_clave' then v_max := 10;
    else raise exception 'Accion no valida' using errcode = '22023';
  end case;
  -- Limpieza barata: mira solo los 50 mas antiguos (los ids crecen con el tiempo).
  delete from kuadra.intentos_registro d
   where d.id in (select v.id from (select i.id, i.creado_en from kuadra.intentos_registro i
                                     order by i.id limit 50) v
                   where v.creado_en < now() - interval '2 days');
  perform pg_advisory_xact_lock(hashtextextended('kuadra.registro:' || p_accion || ':' || p_ip_hash, 0));
  select count(*) into v_n from kuadra.intentos_registro i
   where i.ip_hash = p_ip_hash and i.accion = p_accion and i.creado_en > now() - v_ventana;
  if v_n >= v_max then
    return true;
  end if;
  insert into kuadra.intentos_registro (accion, ip_hash) values (p_accion, p_ip_hash);
  return false;
end
$$;

create or replace function kuadra.registro_planes()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'planes', (select coalesce(jsonb_agg(to_jsonb(p) - 'activo' order by p.orden, p.codigo), '[]'::jsonb)
                 from kuadra.planes p where p.activo),
    'contacto', jsonb_build_object('whatsapp', a.j ->> 'contacto_whatsapp', 'correo', a.j ->> 'contacto_correo'))
  from (select kuadra.ajustes_interno() as j) a
$$;

-- Guarda una solicitud. No devuelve nada: la respuesta publica es siempre igual.
-- Mas de 3 del mismo correo en un dia se ignoran en silencio.
create or replace function kuadra.registro_solicitar(p jsonb, p_ip_hash text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_correo text := lower(btrim(coalesce(p ->> 'correo', '')));
begin
  if (p -> 'autoriza_datos') is distinct from 'true'::jsonb or (p -> 'mayor_edad') is distinct from 'true'::jsonb
     or btrim(coalesce(p ->> 'politica_version', '')) = '' then
    raise exception 'Faltan las autorizaciones' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('kuadra.solicitud:' || v_correo, 0));
  if (select count(*) from kuadra.solicitudes s
       where s.correo = v_correo and s.creada_en > now() - interval '24 hours') >= 3 then
    return;
  end if;
  insert into kuadra.solicitudes (persona, empresa, correo, telefono, rutas_estimadas, plan_interes, ip_hash,
                                  politica_version)
  values (btrim(p ->> 'persona'), btrim(p ->> 'empresa'), v_correo, btrim(p ->> 'telefono'),
          (p ->> 'rutas')::integer,
          (select pl.codigo from kuadra.planes pl where pl.codigo = p ->> 'plan'),
          p_ip_hash, left(btrim(p ->> 'politica_version'), 40));
end
$$;

-- Genera (o reemplaza) el enlace de activacion. p_actor = persona del JWT ya validado.
create or replace function kuadra.registro_enlace(p_actor uuid, p_solicitud uuid, p_token_hash text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_vence  timestamptz := now() + interval '72 hours';
  v_correo text;
begin
  if not exists (select 1 from kuadra.plataforma_admins a where a.user_id = p_actor) then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  update kuadra.solicitudes
     set token_hash = p_token_hash, token_vence = v_vence, estado = 'enlace_enviado'
   where id = p_solicitud and estado in ('nueva', 'enlace_enviado')
  returning correo into v_correo;
  if v_correo is null then
    raise exception 'La solicitud no existe o ya fue resuelta' using errcode = '55000';
  end if;
  insert into kuadra.plataforma_eventos (actor, accion, datos)
  values (p_actor, 'enlace_activacion', jsonb_build_object('solicitud_id', p_solicitud));
  return jsonb_build_object('vence', v_vence, 'correo', v_correo);
end
$$;

-- null si el enlace no sirve.
create or replace function kuadra.registro_consultar(p_token_hash text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('empresa', s.empresa, 'persona', s.persona, 'correo', s.correo,
           'cuenta_existente', c.cuenta <> 'ninguna', 'cuenta_confirmada', c.cuenta = 'confirmada')
    from kuadra.solicitudes s
   cross join lateral (select kuadra.cuenta_de_correo(s.correo) as cuenta) c
   where s.token_hash = p_token_hash and s.estado = 'enlace_enviado' and s.token_vence > now()
$$;

create or replace function kuadra.registro_activar(p_token_hash text, p_uid uuid, p_usuario text, p_persona text,
                                                   p_version_terminos text)
returns uuid
language sql security definer set search_path = ''
as $$ select kuadra.activar_interna(p_token_hash, p_uid, p_usuario, p_persona, p_version_terminos) $$;

-- Administrador que creo la empresa (solo si sigue siendo administrador activo).
create or replace function kuadra.registro_clave_destino(p_actor uuid, p_org uuid)
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid;
begin
  if not exists (select 1 from kuadra.plataforma_admins a where a.user_id = p_actor) then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  select o.creada_por into v_uid
    from kuadra.organizaciones o
    join kuadra.membresias m on m.org_id = o.id and m.perfil_id = o.creada_por and m.rol = 'admin' and m.activo
   where o.id = p_org;
  if v_uid is null then
    raise exception 'La empresa no tiene un administrador que la haya creado' using errcode = '55000';
  end if;
  return v_uid;
end
$$;

create or replace function kuadra.registro_clave_enlace(p_actor uuid, p_org uuid, p_token_hash text)
returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := kuadra.registro_clave_destino(p_actor, p_org);
  v_vence timestamptz := now() + interval '2 hours';
begin
  update kuadra.enlaces_clave set usado_en = now() where perfil_id = v_uid and usado_en is null;
  insert into kuadra.enlaces_clave (perfil_id, org_id, token_hash, token_vence)
  values (v_uid, p_org, p_token_hash, v_vence);
  insert into kuadra.plataforma_eventos (actor, accion, org_id)
  values (p_actor, 'enlace_clave', p_org);
  return v_vence;
end
$$;

-- Consume el enlace (atomico: un solo uso). null si no sirve.
create or replace function kuadra.registro_clave_consumir(p_token_hash text)
returns uuid
language sql security definer set search_path = ''
as $$
  update kuadra.enlaces_clave set usado_en = now()
   where token_hash = p_token_hash and usado_en is null and token_vence > now()
  returning perfil_id
$$;

-- Devuelve el enlace si no se pudo cambiar la contraseña (solo mientras no haya vencido).
create or replace function kuadra.registro_clave_liberar(p_token_hash text)
returns void
language sql security definer set search_path = ''
as $$
  update kuadra.enlaces_clave e set usado_en = null
   where e.token_hash = p_token_hash and e.token_vence > now()
     and not exists (select 1 from kuadra.enlaces_clave n
                      where n.perfil_id = e.perfil_id and n.creado_en > e.creado_en)
$$;

-- ---------------------------------------------------------------------------
-- 11. mis_contextos y descargar_ruta: igual que antes (migraciones 0600 y 0800) mas "suscripcion"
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
           and (kuadra.ruta_visible(o.id, r.id) or m.rol = 'bodeguero')), '[]'::jsonb),
      'suscripcion', kuadra.suscripcion_de(o.id))
    order by o.nombre, o.id), '[]'::jsonb)
  from kuadra.membresias m
  join kuadra.organizaciones o on o.id = m.org_id
  where m.perfil_id = auth.uid() and m.activo and o.activa
$$;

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
  v_cobrador  uuid;
  v_cerrada   jsonb;
begin
  select r.* into v_ruta from kuadra.rutas r where r.id = p_ruta_id;
  if v_ruta.id is null or not kuadra.ruta_visible(v_ruta.org_id, v_ruta.id) then
    raise exception 'Ruta no disponible' using errcode = '42501';
  end if;
  select o.* into v_org from kuadra.organizaciones o where o.id = v_ruta.org_id;

  -- Nunca se entregan esperado ni diferencia de una caja sin cerrar (arqueo ciego).
  select s.id, s.cobrador_id, jsonb_build_object(
           'id', s.id, 'fecha', s.fecha, 'estado', s.estado, 'base_inicial', s.base_inicial,
           'cobrador_id', s.cobrador_id,
           'arqueo_ciego', s.arqueo_ciego or coalesce(v_org.config ->> 'arqueo_ciego', 'false') = 'true',
           'efectivo_declarado', s.efectivo_declarado, 'precierre_en', s.precierre_en)
    into v_sesion_id, v_cobrador, v_sesion
    from kuadra.sesiones_caja s
   where s.ruta_id = v_ruta.id and s.estado in ('abierta', 'precerrada')
   order by s.fecha desc limit 1;

  select jsonb_build_object('id', s.id, 'fecha', s.fecha, 'contado', s.efectivo_contado,
           'esperado', s.efectivo_esperado, 'diferencia', s.diferencia)
    into v_cerrada
    from kuadra.sesiones_caja s
   where s.ruta_id = v_ruta.id and s.estado = 'cerrada'
     and s.fecha = (now() at time zone v_org.zona_horaria)::date;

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
    'movimientos_sesion', (select coalesce(jsonb_agg(to_jsonb(mv) order by mv.creada_en, mv.id), '[]'::jsonb)
                             from kuadra.movimientos_caja mv
                            where v_sesion_id is not null and mv.org_id = v_ruta.org_id
                              and mv.sesion_caja_id = v_sesion_id),
    'gastos_sesion', (select coalesce(jsonb_agg(to_jsonb(g) order by g.client_created_at, g.id), '[]'::jsonb)
                        from kuadra.gastos g
                       where v_sesion_id is not null and g.org_id = v_ruta.org_id
                         and g.sesion_caja_id = v_sesion_id),
    'sesion_cerrada', v_cerrada,
    'tope_gasto', kuadra.tope_gasto_de(v_ruta.org_id, v_ruta.id, coalesce(v_cobrador, v_ruta.cobrador_id)),
    'pagos_oficina', v_nov -> 'pagos_oficina',
    'rechazos', v_nov -> 'rechazos',
    'suscripcion', kuadra.suscripcion_de(v_ruta.org_id));
end
$$;

-- ---------------------------------------------------------------------------
-- 12. Permisos
-- ---------------------------------------------------------------------------
-- Internas y de disparadores: nadie de la API.
revoke all on function
  kuadra.pagos_suscripcion_transiciones(), kuadra.hoy_suscripcion(text),
  kuadra.estado_suscripcion(boolean, text, date, date), kuadra.fin_periodo(date, text),
  kuadra.limite_rutas(text, text, integer, integer), kuadra.rutas_activas(uuid),
  kuadra.org_solo_lectura(uuid), kuadra.exigir_suscripcion_rutas(), kuadra.es_cambio(uuid, text, integer),
  kuadra.credito_disponible(uuid), kuadra.inicio_periodo(uuid, boolean), kuadra.base_suscripcion(uuid),
  kuadra.cuenta_de_correo(text), kuadra.suscripcion_interna(uuid),
  kuadra.crear_suscripcion_prueba(), kuadra.exigir_suscripcion_vigente(), kuadra.exigir_limite_rutas(uuid),
  kuadra.limite_rutas_alta(), kuadra.limite_rutas_activar(), kuadra.exigir_plataforma(),
  kuadra.exigir_admin_org(uuid), kuadra.evento(text, uuid, jsonb), kuadra.hash_token(text),
  kuadra.correo_confirmado(uuid), kuadra.plan_json(text), kuadra.pago_suscripcion_json(kuadra.pagos_suscripcion),
  kuadra.ajustes_interno(), kuadra.precio_interno(uuid, text, text, integer),
  kuadra.exigir_cabe_plan(uuid, text, integer), kuadra.aplicar_pago_suscripcion(uuid),
  kuadra.crear_organizacion_interna(uuid, text, text, text), kuadra.activar_interna(text, uuid, text, text, text),
  kuadra.plataforma_fila(uuid)
  from public, anon, authenticated, service_role;

-- kuadra-usuarios pregunta antes de crear una cuenta en Auth.
grant execute on function kuadra.org_solo_lectura(uuid) to service_role;

revoke all on function kuadra.crear_organizacion(text, text, text) from public, anon, authenticated;
grant execute on function kuadra.crear_organizacion(text, text, text) to service_role;

revoke all on function
  kuadra.suscripcion_de(uuid), kuadra.mis_contextos(), kuadra.descargar_ruta(uuid),
  kuadra.activar_solicitud(text, text, text, text), kuadra.mi_suscripcion(uuid),
  kuadra.calcular_precio(uuid, text, text, integer), kuadra.reportar_pago_suscripcion(jsonb),
  kuadra.solicitar_servicio(uuid, text), kuadra.plataforma_resumen(),
  kuadra.plataforma_organizaciones(text, text, integer, uuid), kuadra.plataforma_organizacion(uuid),
  kuadra.plataforma_pagos(text), kuadra.plataforma_registrar_pago(jsonb),
  kuadra.plataforma_resolver_pago(uuid, text, text), kuadra.plataforma_ajustar_suscripcion(jsonb),
  kuadra.plataforma_suspender(uuid, boolean, text), kuadra.plataforma_planes(),
  kuadra.plataforma_guardar_plan(jsonb), kuadra.plataforma_servicio(uuid, text, text),
  kuadra.plataforma_guardar_servicio(jsonb), kuadra.plataforma_solicitudes(text),
  kuadra.plataforma_descartar_solicitud(uuid, text), kuadra.plataforma_ajustes_ver(),
  kuadra.plataforma_guardar_ajustes(jsonb)
  from public, anon;
grant execute on function
  kuadra.suscripcion_de(uuid), kuadra.mis_contextos(), kuadra.descargar_ruta(uuid),
  kuadra.activar_solicitud(text, text, text, text), kuadra.mi_suscripcion(uuid),
  kuadra.calcular_precio(uuid, text, text, integer), kuadra.reportar_pago_suscripcion(jsonb),
  kuadra.solicitar_servicio(uuid, text), kuadra.plataforma_resumen(),
  kuadra.plataforma_organizaciones(text, text, integer, uuid), kuadra.plataforma_organizacion(uuid),
  kuadra.plataforma_pagos(text), kuadra.plataforma_registrar_pago(jsonb),
  kuadra.plataforma_resolver_pago(uuid, text, text), kuadra.plataforma_ajustar_suscripcion(jsonb),
  kuadra.plataforma_suspender(uuid, boolean, text), kuadra.plataforma_planes(),
  kuadra.plataforma_guardar_plan(jsonb), kuadra.plataforma_servicio(uuid, text, text),
  kuadra.plataforma_guardar_servicio(jsonb), kuadra.plataforma_solicitudes(text),
  kuadra.plataforma_descartar_solicitud(uuid, text), kuadra.plataforma_ajustes_ver(),
  kuadra.plataforma_guardar_ajustes(jsonb)
  to authenticated, service_role;

revoke all on function
  kuadra.registro_limitar(text, text), kuadra.registro_planes(), kuadra.registro_solicitar(jsonb, text),
  kuadra.registro_enlace(uuid, uuid, text), kuadra.registro_consultar(text),
  kuadra.registro_activar(text, uuid, text, text, text), kuadra.registro_clave_destino(uuid, uuid),
  kuadra.registro_clave_enlace(uuid, uuid, text), kuadra.registro_clave_consumir(text),
  kuadra.registro_clave_liberar(text)
  from public, anon, authenticated;
grant execute on function
  kuadra.registro_limitar(text, text), kuadra.registro_planes(), kuadra.registro_solicitar(jsonb, text),
  kuadra.registro_enlace(uuid, uuid, text), kuadra.registro_consultar(text),
  kuadra.registro_activar(text, uuid, text, text, text), kuadra.registro_clave_destino(uuid, uuid),
  kuadra.registro_clave_enlace(uuid, uuid, text), kuadra.registro_clave_consumir(text),
  kuadra.registro_clave_liberar(text)
  to service_role;
