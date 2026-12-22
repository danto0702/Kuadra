-- Kuadra de PascalIA - Etapa 6: mapa y orden de ruta. Solo schema kuadra. Idempotente.

-- ---------------------------------------------------------------------------
-- 1. Plan de visitas por ruta
--    Sin grant de UPDATE (los de rutas son por columna): solo se escribe con guardar_plan_ruta.
--    El INSERT es de tabla, por eso la politica exige que nazcan vacias.
-- ---------------------------------------------------------------------------
alter table kuadra.rutas add column if not exists plan_visitas jsonb;
alter table kuadra.rutas add column if not exists plan_actualizado_en timestamptz;
alter table kuadra.rutas drop constraint if exists rutas_plan_objeto_chk;
alter table kuadra.rutas add constraint rutas_plan_objeto_chk
  check (plan_visitas is null or jsonb_typeof(plan_visitas) = 'object');

drop policy if exists rutas_ins on kuadra.rutas;
create policy rutas_ins on kuadra.rutas for insert to authenticated
  with check (kuadra.rol_en(org_id) = 'admin' and plan_visitas is null and plan_actualizado_en is null);

-- ---------------------------------------------------------------------------
-- 2. Guardar el plan (ultimo en escribir gana)
-- ---------------------------------------------------------------------------
-- Valida una lista de ids y devuelve solo los clientes de esa organizacion y ruta, en orden.
create or replace function kuadra.ids_de_plan(p_lista jsonb, p_org uuid, p_ruta uuid, p_campo text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_total integer;
begin
  if p_lista is null or jsonb_typeof(p_lista) <> 'array' then
    raise exception 'El campo % debe ser una lista', p_campo using errcode = '22023';
  end if;
  v_total := jsonb_array_length(p_lista);
  if v_total > 2000 then
    raise exception 'El campo % admite maximo 2000 clientes', p_campo using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lista) e
              where jsonb_typeof(e.value) <> 'string'
                 or (e.value #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'El campo % tiene un identificador no valido', p_campo using errcode = '22023';
  end if;
  if (select count(distinct lower(e.value)) from jsonb_array_elements_text(p_lista) e) <> v_total then
    raise exception 'El campo % tiene clientes repetidos', p_campo using errcode = '22023';
  end if;
  -- Los que ya no pertenecen (o nunca pertenecieron) a la ruta se descartan sin avisar.
  return (select coalesce(jsonb_agg(c.id order by x.n), '[]'::jsonb)
            from jsonb_array_elements_text(p_lista) with ordinality x(v, n)
            join kuadra.clientes c on c.id = x.v::uuid and c.org_id = p_org and c.ruta_id = p_ruta);
end
$$;

-- p = {ruta_id, plan: {orden, base, circuito, seleccion}, cliente_en}
create or replace function kuadra.guardar_plan_ruta(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_ruta   kuadra.rutas;
  v_plan   jsonb := p -> 'plan';
  v_base   jsonb;
  v_sel    jsonb;
  v_norm   jsonb;
  v_en     timestamptz;
  v_fecha  text;
begin
  select r.* into v_ruta from kuadra.rutas r where r.id = (p ->> 'ruta_id')::uuid for update;
  if v_ruta.id is null or not kuadra.ruta_visible(v_ruta.org_id, v_ruta.id) then
    raise exception 'Ruta no disponible' using errcode = '42501';
  end if;

  v_en := (p ->> 'cliente_en')::timestamptz;
  if v_en is null then
    raise exception 'Falta la hora del cambio (cliente_en)' using errcode = '22023';
  end if;
  v_en := least(v_en, now());

  if v_plan is null or jsonb_typeof(v_plan) <> 'object' then
    raise exception 'El plan debe ser un objeto' using errcode = '22023';
  end if;
  if jsonb_typeof(v_plan -> 'circuito') is distinct from 'boolean' then
    raise exception 'El campo circuito debe ser verdadero o falso' using errcode = '22023';
  end if;

  v_base := coalesce(v_plan -> 'base', 'null'::jsonb);
  if v_base <> 'null'::jsonb then
    if jsonb_typeof(v_base) <> 'object'
       or jsonb_typeof(v_base -> 'nombre') is distinct from 'string'
       or length(v_base ->> 'nombre') > 80
       or jsonb_typeof(v_base -> 'lat') is distinct from 'number'
       or jsonb_typeof(v_base -> 'lng') is distinct from 'number' then
      raise exception 'El punto de partida no es valido (nombre de maximo 80 caracteres, lat y lng)'
        using errcode = '22023';
    end if;
    if (v_base ->> 'lat')::numeric not between -90 and 90
       or (v_base ->> 'lng')::numeric not between -180 and 180 then
      raise exception 'El punto de partida esta fuera de rango' using errcode = '22023';
    end if;
    v_base := jsonb_build_object('nombre', v_base -> 'nombre', 'lat', v_base -> 'lat', 'lng', v_base -> 'lng');
  end if;

  v_sel := coalesce(v_plan -> 'seleccion', 'null'::jsonb);
  if v_sel <> 'null'::jsonb then
    v_fecha := v_sel ->> 'fecha';
    if jsonb_typeof(v_sel) <> 'object' or v_fecha is null or v_fecha !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'La seleccion del dia no es valida' using errcode = '22023';
    end if;
    perform v_fecha::date;
    v_sel := jsonb_build_object(
      'fecha', v_fecha,
      'incluidos', kuadra.ids_de_plan(v_sel -> 'incluidos', v_ruta.org_id, v_ruta.id, 'incluidos'),
      'excluidos', kuadra.ids_de_plan(v_sel -> 'excluidos', v_ruta.org_id, v_ruta.id, 'excluidos'));
  end if;

  v_norm := jsonb_build_object(
    'orden', kuadra.ids_de_plan(v_plan -> 'orden', v_ruta.org_id, v_ruta.id, 'orden'),
    'base', v_base,
    'circuito', v_plan -> 'circuito',
    'seleccion', v_sel);

  if v_ruta.plan_actualizado_en > v_en then
    return jsonb_build_object('guardado', false, 'plan', v_ruta.plan_visitas,
                              'plan_actualizado_en', v_ruta.plan_actualizado_en);
  end if;

  update kuadra.rutas set plan_visitas = v_norm, plan_actualizado_en = v_en where id = v_ruta.id;
  -- rutas no tiene trigger de auditoria: se deja rastro aqui, solo si el plan cambio y sin
  -- copiar coordenadas ni nombres.
  if v_ruta.plan_visitas is distinct from v_norm then
    insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
    values (v_ruta.org_id, auth.uid(), 'guardar_plan_ruta', 'rutas', v_ruta.id,
            jsonb_build_object('paradas', jsonb_array_length(v_norm -> 'orden'),
                               'con_base', v_base <> 'null'::jsonb,
                               'circuito', v_norm -> 'circuito',
                               'cliente_en', v_en));
  end if;
  return jsonb_build_object('guardado', true, 'plan', v_norm, 'plan_actualizado_en', v_en);
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Ubicacion del cliente
--    El cobrador solo puede fijarla si no existe: cambiarla anularia la alerta "lejos".
-- ---------------------------------------------------------------------------
create or replace function kuadra.fijar_ubicacion_cliente(p_cliente_id uuid, p_lat double precision,
                                                          p_lng double precision)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_c kuadra.clientes;
begin
  select c.* into v_c from kuadra.clientes c where c.id = p_cliente_id for update;
  if v_c.id is null or not kuadra.ruta_visible(v_c.org_id, v_c.ruta_id) then
    raise exception 'Cliente no disponible' using errcode = '42501';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'La ubicacion no es valida' using errcode = '22023';
  end if;
  if v_c.lat = p_lat and v_c.lng = p_lng then
    return;  -- repetir el mismo envio no cambia nada
  end if;
  if kuadra.rol_en(v_c.org_id) = 'cobrador' and (v_c.lat is not null or v_c.lng is not null) then
    raise exception 'El cliente ya tiene ubicacion: solo un administrador o supervisor puede cambiarla'
      using errcode = '42501';
  end if;
  update kuadra.clientes set lat = p_lat, lng = p_lng where id = v_c.id;
  -- La auditoria de clientes excluye datos personales: se registra el hecho, no las coordenadas.
  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_c.org_id, auth.uid(), 'fijar_ubicacion_cliente', 'clientes', v_c.id,
          jsonb_build_object('tenia_ubicacion', v_c.lat is not null and v_c.lng is not null));
end
$$;

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
revoke all on function kuadra.ids_de_plan(jsonb, uuid, uuid, text) from public, anon, authenticated;
revoke all on function kuadra.guardar_plan_ruta(jsonb),
  kuadra.fijar_ubicacion_cliente(uuid, double precision, double precision) from public, anon;
grant execute on function kuadra.guardar_plan_ruta(jsonb),
  kuadra.fijar_ubicacion_cliente(uuid, double precision, double precision)
  to authenticated, service_role;
