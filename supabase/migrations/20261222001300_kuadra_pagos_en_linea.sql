-- Kuadra de PascalIA - Pago en linea con Wompi (servidor). Solo schema kuadra.
-- Idempotente. Contrato: docs/SUSCRIPCIONES.md, "Pago en linea con Wompi".
-- Candados: siempre primero la fila de la suscripcion y despues la del intento.

-- ---------------------------------------------------------------------------
-- 1. Intentos de pago en linea (aparte de pagos_suscripcion: un pago abandonado no bloquea el manual)
-- ---------------------------------------------------------------------------
create table if not exists kuadra.pagos_en_linea (
  referencia        text primary key check (referencia ~ '^KUA-[0-9a-f]{32}$'),
  -- id en pagos_suscripcion al aprobarse (nulo mientras no se aplique); sin FK: esa tabla se protege sola
  pago_id           uuid unique,
  org_id            uuid not null references kuadra.organizaciones (id),
  creado_por        uuid not null,
  plan_codigo       text not null references kuadra.planes (codigo),
  ciclo             text not null check (ciclo in ('mensual', 'anual')),
  rutas_adicionales integer not null check (rutas_adicionales between 0 and 500),
  monto             bigint not null check (monto >= 1500),
  credito           bigint not null default 0 check (credito >= 0),
  cambio            boolean not null default false,
  base_reporte      jsonb not null,
  pruebas           boolean not null,
  estado            text not null default 'creado'
                    check (estado in ('creado', 'aprobado', 'rechazado', 'por_revisar', 'cerrado')),
  wompi_id          text unique check (length(wompi_id) between 1 and 100),
  wompi_estado      text,
  medio             text check (length(medio) <= 60),
  motivo            text,
  creado_en         timestamptz not null default clock_timestamp(),
  vence_en          timestamptz not null,
  resuelto_en       timestamptz,
  cerrado_por       uuid,
  cerrado_en        timestamptz,
  nota_cierre       text check (length(nota_cierre) <= 500)
);
create index if not exists pagos_en_linea_org_idx on kuadra.pagos_en_linea (org_id, creado_en desc);
create index if not exists pagos_en_linea_estado_idx on kuadra.pagos_en_linea (estado, creado_en desc);

alter table kuadra.pagos_en_linea enable row level security;
alter table kuadra.pagos_en_linea force row level security;
drop policy if exists dueno_migraciones on kuadra.pagos_en_linea;
do $$
begin
  execute format('create policy dueno_migraciones on kuadra.pagos_en_linea as permissive for all to %I using (true) with check (true)',
                 current_user);
end
$$;
revoke all on kuadra.pagos_en_linea from public, anon, authenticated, service_role;
grant select on kuadra.pagos_en_linea to service_role;

-- ---------------------------------------------------------------------------
-- 2. Inmutabilidad
-- ---------------------------------------------------------------------------
create or replace function kuadra.pagos_en_linea_transiciones()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.estado <> new.estado and not (
       (old.estado = 'creado' and new.estado in ('aprobado', 'rechazado', 'por_revisar'))
    or (old.estado = 'rechazado' and new.estado in ('aprobado', 'por_revisar'))
    or (old.estado = 'aprobado' and new.estado = 'por_revisar')
    or (old.estado = 'por_revisar' and new.estado = 'cerrado')
    -- otra transaccion aprobada despues de cerrar: vuelve a la lista (el cierre queda en los eventos)
    or (old.estado = 'cerrado' and new.estado = 'por_revisar' and new.motivo = 'duplicado')) then
    raise exception 'El pago en linea no puede pasar de % a %', old.estado, new.estado using errcode = '55000';
  end if;
  -- la transaccion que movio dinero y el pago aplicado no se reemplazan
  if (old.estado in ('aprobado', 'por_revisar', 'cerrado') and old.wompi_id is distinct from new.wompi_id)
     or (old.pago_id is not null and old.pago_id is distinct from new.pago_id) then
    raise exception 'La transaccion aplicada del pago en linea no se puede cambiar' using errcode = '55000';
  end if;
  return new;
end
$$;

drop trigger if exists proteger_columnas on kuadra.pagos_en_linea;
create trigger proteger_columnas before update on kuadra.pagos_en_linea
  for each row execute function kuadra.proteger_columnas(
    'estado,pago_id,wompi_id,wompi_estado,medio,motivo,resuelto_en,cerrado_por,cerrado_en,nota_cierre');
alter table kuadra.pagos_en_linea enable always trigger proteger_columnas;
drop trigger if exists transiciones on kuadra.pagos_en_linea;
create trigger transiciones before update on kuadra.pagos_en_linea
  for each row execute function kuadra.pagos_en_linea_transiciones();
alter table kuadra.pagos_en_linea enable always trigger transiciones;
drop trigger if exists zz_no_delete on kuadra.pagos_en_linea;
create trigger zz_no_delete before delete on kuadra.pagos_en_linea
  for each row execute function kuadra.bloquear_borrado();
alter table kuadra.pagos_en_linea enable always trigger zz_no_delete;
drop trigger if exists zz_no_truncate on kuadra.pagos_en_linea;
create trigger zz_no_truncate before truncate on kuadra.pagos_en_linea
  for each statement execute function kuadra.bloquear_borrado();
alter table kuadra.pagos_en_linea enable always trigger zz_no_truncate;

-- ---------------------------------------------------------------------------
-- 3. Crear y confirmar (solo service_role: las llama kuadra-pagos)
-- ---------------------------------------------------------------------------
create or replace function kuadra.crear_pago_en_linea(
  p_org_id uuid, p_plan text, p_ciclo text, p_rutas_adicionales integer, p_actor uuid, p_pruebas boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_adic   integer := coalesce(p_rutas_adicionales, 0);
  v_precio jsonb;
  v_monto  bigint;
  v_ref    text := 'KUA-' || replace(gen_random_uuid()::text, '-', '');
  v_vence  timestamptz := date_trunc('milliseconds', clock_timestamp() + interval '1 hour');
begin
  if not exists (select 1 from kuadra.membresias m join kuadra.organizaciones o on o.id = m.org_id
                  where m.org_id = p_org_id and m.perfil_id = p_actor and m.rol = 'admin' and m.activo
                    and o.activa) then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_pruebas is null then
    raise exception 'Falta el ambiente' using errcode = '22023';
  end if;
  -- candado por organizacion: tambien hace exacto el limite de intentos
  perform 1 from kuadra.suscripciones s where s.org_id = p_org_id for no key update;
  if (select count(*) from kuadra.pagos_en_linea x
       where x.org_id = p_org_id and x.creado_en > clock_timestamp() - interval '24 hours') >= 20 then
    raise exception 'Demasiados intentos de pago hoy. Intenta más tarde' using errcode = '54000';
  end if;
  if exists (select 1 from kuadra.planes pl where pl.codigo = p_plan and not pl.activo)
     and p_plan is distinct from (select s.plan_codigo from kuadra.suscripciones s where s.org_id = p_org_id) then
    raise exception 'El plan no esta disponible' using errcode = '22023';
  end if;
  -- con un reporte a mano pendiente, el pago en linea quedaria cobrado y sin aplicar
  if exists (select 1 from kuadra.pagos_suscripcion x where x.org_id = p_org_id and x.estado = 'reportado') then
    raise exception 'Ya tienes un pago por confirmar' using errcode = '55000';
  end if;
  v_precio := kuadra.precio_interno(p_org_id, p_plan, p_ciclo, v_adic);
  perform kuadra.exigir_cabe_plan(p_org_id, p_plan, v_adic);
  v_monto := (v_precio ->> 'total')::bigint;
  if ((v_precio -> 'cambio')::boolean
      and (v_precio ->> 'credito')::bigint >= (v_precio ->> 'base')::bigint + (v_precio ->> 'adicionales')::bigint)
     or v_monto < 1500 then
    raise exception 'Escríbenos para hacer este cambio' using errcode = '55000';
  end if;

  insert into kuadra.pagos_en_linea (referencia, org_id, creado_por, plan_codigo, ciclo, rutas_adicionales,
                                     monto, credito, cambio, base_reporte, pruebas, vence_en)
  values (v_ref, p_org_id, p_actor, p_plan, p_ciclo, v_adic, v_monto, (v_precio ->> 'credito')::bigint,
          (v_precio -> 'cambio')::boolean, kuadra.base_suscripcion(p_org_id), p_pruebas, v_vence);
  return jsonb_build_object('referencia', v_ref, 'monto', v_monto, 'vence', v_vence);
end
$$;

-- Los datos (estado, centavos, moneda) vienen de consultar la transaccion en Wompi.
create or replace function kuadra.confirmar_pago_en_linea(
  p_referencia text, p_wompi_id text, p_estado text, p_centavos bigint, p_moneda text, p_medio text,
  p_pruebas boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_org    uuid;
  v_i      kuadra.pagos_en_linea%rowtype;
  v_medio  text := nullif(left(btrim(coalesce(p_medio, '')), 60), '');
  v_estado text;
  v_motivo text;
  v_pago   uuid;
  v_datos  jsonb;
begin
  if coalesce(length(p_wompi_id), 0) not between 1 and 100 or p_pruebas is null
     or p_estado is null or p_estado not in ('APPROVED', 'DECLINED', 'VOIDED', 'ERROR', 'PENDING') then
    raise exception 'Datos de la transaccion no validos' using errcode = '22023';
  end if;
  select x.org_id into v_org from kuadra.pagos_en_linea x where x.referencia = p_referencia;
  if v_org is null then
    raise exception 'Intento de pago no encontrado' using errcode = 'P0002';
  end if;
  perform 1 from kuadra.suscripciones s where s.org_id = v_org for no key update;
  select * into v_i from kuadra.pagos_en_linea x where x.referencia = p_referencia for update;
  v_datos := jsonb_build_object('referencia', p_referencia, 'wompi_id', p_wompi_id, 'centavos', p_centavos,
                                'moneda', p_moneda, 'medio', v_medio, 'pruebas', p_pruebas);

  if v_i.estado in ('aprobado', 'por_revisar', 'cerrado') then
    -- ya hubo dinero con la transaccion v_i.wompi_id
    if p_wompi_id <> v_i.wompi_id then
      if p_estado = 'APPROVED' then
        if not exists (select 1 from kuadra.plataforma_eventos e
                        where e.org_id = v_org and e.accion = 'en_linea_duplicado'
                          and e.datos ->> 'referencia' = p_referencia and e.datos ->> 'wompi_id' = p_wompi_id) then
          perform kuadra.evento('en_linea_duplicado', v_org,
                                v_datos || jsonb_build_object('motivo_anterior', v_i.motivo));
          update kuadra.pagos_en_linea set estado = 'por_revisar', motivo = 'duplicado'
           where referencia = p_referencia;
        end if;
      end if;
    elsif p_estado = 'VOIDED' and v_i.wompi_estado is distinct from 'VOIDED' then
      -- anulada despues: no se revierte solo el periodo
      update kuadra.pagos_en_linea
         set wompi_estado = 'VOIDED',
             estado = case when estado = 'aprobado' then 'por_revisar' else estado end,
             motivo = case when estado = 'aprobado' then 'anulada' else motivo end
       where referencia = p_referencia;
      perform kuadra.evento('en_linea_anulada', v_org, v_datos);
    end if;
  elsif p_estado = 'APPROVED' then
    v_motivo := case
      when p_pruebas <> v_i.pruebas then 'ambiente'
      when v_i.pruebas then 'prueba'
      when p_moneda is distinct from 'COP' then 'moneda'
      when p_centavos is distinct from v_i.monto * 100 then 'monto'
      when exists (select 1 from kuadra.pagos_suscripcion x where x.org_id = v_org and x.estado = 'reportado')
        then 'reporte_pendiente' end;
    if v_motivo is null then
      -- subtransaccion: el pago y el periodo quedan los dos o ninguno
      begin
        v_pago := gen_random_uuid();
        insert into kuadra.pagos_suscripcion (id, org_id, estado, monto, medio, referencia, plan_codigo, ciclo,
                                              rutas_adicionales, reportado_por, reportado_en, credito, cambio,
                                              base_reporte)
        values (v_pago, v_org, 'reportado', v_i.monto, 'wompi', p_referencia, v_i.plan_codigo, v_i.ciclo,
                v_i.rutas_adicionales, v_i.creado_por, clock_timestamp(), v_i.credito, v_i.cambio,
                v_i.base_reporte);
        perform kuadra.aplicar_pago_suscripcion(v_pago);
      exception
        -- solo rechazos definitivos; lo pasajero (bloqueos, etc.) sube y Wompi reintenta
        when sqlstate '55000' then v_motivo := 'suscripcion_cambiada'; v_pago := null;
        when sqlstate 'KU403' then v_motivo := 'rutas'; v_pago := null;
        when integrity_constraint_violation or data_exception then v_motivo := 'no_aplicable'; v_pago := null;
      end;
    end if;
    update kuadra.pagos_en_linea
       set estado = case when v_motivo is null then 'aprobado' else 'por_revisar' end,
           motivo = v_motivo, pago_id = v_pago, wompi_id = p_wompi_id, wompi_estado = p_estado,
           medio = v_medio, resuelto_en = clock_timestamp()
     where referencia = p_referencia;
    if v_motivo is null then
      perform kuadra.evento('en_linea_aprobado', v_org, v_datos || jsonb_build_object('pago_id', v_pago));
    else
      perform kuadra.evento('en_linea_por_revisar', v_org, v_datos || jsonb_build_object('motivo', v_motivo));
    end if;
  elsif p_estado <> 'PENDING' then
    update kuadra.pagos_en_linea
       set estado = 'rechazado', wompi_id = p_wompi_id, wompi_estado = p_estado, medio = v_medio,
           resuelto_en = clock_timestamp()
     where referencia = p_referencia
       and (estado, wompi_id, wompi_estado) is distinct from ('rechazado', p_wompi_id, p_estado);
  end if;

  select x.estado, x.motivo into v_estado, v_motivo
    from kuadra.pagos_en_linea x where x.referencia = p_referencia;
  return jsonb_build_object('estado', v_estado, 'motivo', v_motivo, 'org_id', v_org);
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Empresa y plataforma
-- ---------------------------------------------------------------------------
create or replace function kuadra.estado_pago_en_linea(p_org_id uuid, p_referencia text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  perform kuadra.exigir_admin_org(p_org_id);
  select jsonb_build_object('estado', x.estado, 'monto', x.monto) into v
    from kuadra.pagos_en_linea x where x.org_id = p_org_id and x.referencia = p_referencia;
  if v is null then
    raise exception 'Pago no encontrado' using errcode = 'P0002';
  end if;
  return v;
end
$$;

create or replace function kuadra.plataforma_en_linea(p_estado text default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform kuadra.exigir_plataforma();
  return (select coalesce(jsonb_agg(x.j order by x.creado_en desc, x.referencia), '[]'::jsonb)
            from (select to_jsonb(p) - 'base_reporte' || jsonb_build_object(
                           'org_nombre', o.nombre,
                           'otras_transacciones', (select coalesce(jsonb_agg(e.datos ->> 'wompi_id' order by e.id), '[]'::jsonb)
                                                     from kuadra.plataforma_eventos e
                                                    where e.org_id = p.org_id and e.accion = 'en_linea_duplicado'
                                                      and e.datos ->> 'referencia' = p.referencia)) as j,
                         p.creado_en, p.referencia
                    from kuadra.pagos_en_linea p
                    join kuadra.organizaciones o on o.id = p.org_id
                   where p_estado is null or p.estado = p_estado
                   order by p.creado_en desc, p.referencia limit 500) x);
end
$$;

create or replace function kuadra.plataforma_cerrar_en_linea(p_referencia text, p_nota text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_org  uuid;
  v_i    kuadra.pagos_en_linea%rowtype;
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
begin
  perform kuadra.exigir_plataforma();
  if v_nota is null or length(v_nota) > 500 then
    raise exception 'La nota es obligatoria (maximo 500 caracteres)' using errcode = '22023';
  end if;
  select x.org_id into v_org from kuadra.pagos_en_linea x where x.referencia = p_referencia;
  if v_org is null then
    raise exception 'Pago no encontrado' using errcode = '22023';
  end if;
  perform 1 from kuadra.suscripciones s where s.org_id = v_org for no key update;
  select * into v_i from kuadra.pagos_en_linea x where x.referencia = p_referencia for update;
  if v_i.estado <> 'por_revisar' then
    raise exception 'Solo se cierra un pago por revisar (estado actual: %)', v_i.estado using errcode = '55000';
  end if;
  update kuadra.pagos_en_linea
     set estado = 'cerrado', cerrado_por = auth.uid(), cerrado_en = clock_timestamp(), nota_cierre = v_nota
   where referencia = p_referencia;
  perform kuadra.evento('cerrar_en_linea', v_org, jsonb_build_object('referencia', p_referencia, 'nota', v_nota));
end
$$;

-- Igual que en la migracion 1100, mas en_linea_por_revisar.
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
    'mensual_recurrente', v_mrr,
    'en_linea_por_revisar', (select count(*) from kuadra.pagos_en_linea p where p.estado = 'por_revisar'));
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Permisos
-- ---------------------------------------------------------------------------
revoke all on function kuadra.pagos_en_linea_transiciones() from public, anon, authenticated, service_role;

revoke all on function
  kuadra.crear_pago_en_linea(uuid, text, text, integer, uuid, boolean),
  kuadra.confirmar_pago_en_linea(text, text, text, bigint, text, text, boolean)
  from public, anon, authenticated;
grant execute on function
  kuadra.crear_pago_en_linea(uuid, text, text, integer, uuid, boolean),
  kuadra.confirmar_pago_en_linea(text, text, text, bigint, text, text, boolean)
  to service_role;

revoke all on function kuadra.estado_pago_en_linea(uuid, text) from public, anon, authenticated, service_role;
grant execute on function kuadra.estado_pago_en_linea(uuid, text) to authenticated;

revoke all on function
  kuadra.plataforma_en_linea(text), kuadra.plataforma_cerrar_en_linea(text, text),
  kuadra.plataforma_resumen()
  from public, anon;
grant execute on function
  kuadra.plataforma_en_linea(text), kuadra.plataforma_cerrar_en_linea(text, text),
  kuadra.plataforma_resumen()
  to authenticated, service_role;
