-- Kuadra de PascalIA - Etapa 1 / migracion 4: auditoria encadenada por hash.
-- La tabla kuadra.auditoria se crea en la migracion 1 (otras migraciones la referencian).
-- Cada fila: hash = sha256(hash_anterior || datos canonicos), encadenada por organizacion.
-- Serializacion: pg_advisory_xact_lock por organizacion durante la escritura.
-- Nota de escala: el candado se mantiene hasta el commit, asi que las escrituras auditadas
-- de UNA misma organizacion se serializan (organizaciones distintas no se bloquean entre si).
-- Idempotente.

-- Representacion canonica de una fila (jsonb::text es determinista en Postgres) y su hash.
create or replace function kuadra.hash_auditoria(
  p_hash_anterior bytea, p_org uuid, p_secuencia bigint, p_actor uuid, p_accion text,
  p_tabla text, p_fila_id uuid, p_datos jsonb, p_creado_en timestamptz)
returns bytea
language sql stable set search_path = ''
as $$
  select sha256(
    coalesce(p_hash_anterior, ''::bytea)
    || convert_to(
         jsonb_build_object(
           'org_id', p_org,
           'secuencia', p_secuencia,
           'actor', p_actor,
           'accion', p_accion,
           'tabla', p_tabla,
           'fila_id', p_fila_id,
           'datos', p_datos,
           'creado_en', to_char(p_creado_en at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'))::text,
         'UTF8'))
$$;

-- BEFORE INSERT: asigna secuencia, enlaza con el hash anterior y calcula el hash.
create or replace function kuadra.auditoria_encadenar()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_prev_hash bytea;
  v_prev_sec  bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('kuadra.auditoria:' || new.org_id::text, 0));

  select a.hash, a.secuencia into v_prev_hash, v_prev_sec
    from kuadra.auditoria a
   where a.org_id = new.org_id
   order by a.secuencia desc
   limit 1;

  new.secuencia := coalesce(v_prev_sec, 0) + 1;
  new.hash_anterior := v_prev_hash;
  new.creado_en := clock_timestamp();
  new.datos := coalesce(new.datos, '{}'::jsonb);
  new.hash := kuadra.hash_auditoria(new.hash_anterior, new.org_id, new.secuencia, new.actor,
                                    new.accion, new.tabla, new.fila_id, new.datos, new.creado_en);
  return new;
end
$$;

drop trigger if exists auditoria_encadenar on kuadra.auditoria;
create trigger auditoria_encadenar before insert on kuadra.auditoria
  for each row execute function kuadra.auditoria_encadenar();
alter table kuadra.auditoria enable always trigger auditoria_encadenar;

-- AFTER INSERT/UPDATE: registra la fila. TG_ARGV[0] (opcional) = lista de columnas permitidas
-- separadas por coma (para no copiar datos personales a un registro inmutable).
create or replace function kuadra.auditar_fila()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_new   jsonb := to_jsonb(new);
  v_old   jsonb;
  v_allow text[];
  v_org   uuid;
  v_datos jsonb;
  v_antes jsonb;
  v_desp  jsonb;
begin
  v_allow := case when tg_nargs > 0 then string_to_array(tg_argv[0], ',') else null end;
  v_org := (case when tg_table_name = 'organizaciones' then v_new ->> 'id' else v_new ->> 'org_id' end)::uuid;

  if tg_op = 'INSERT' then
    v_datos := v_new;
    if v_allow is not null then
      select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_datos
        from jsonb_each(v_new) e where e.key = any (v_allow);
    end if;
  else
    v_old := to_jsonb(old);
    select coalesce(jsonb_object_agg(e.key, v_old -> e.key), '{}'::jsonb),
           coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
      into v_antes, v_desp
      from jsonb_each(v_new) e
     where e.value is distinct from v_old -> e.key
       and (v_allow is null or e.key = any (v_allow));
    if v_desp = '{}'::jsonb then
      return null;  -- sin cambios auditables
    end if;
    v_datos := jsonb_build_object('antes', v_antes, 'despues', v_desp);
  end if;

  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_org, auth.uid(), lower(tg_op), tg_table_name, (v_new ->> 'id')::uuid, v_datos);
  return null;
end
$$;

do $$
declare
  t text;
begin
  foreach t in array array['pagos', 'asignaciones_pago', 'creditos', 'sesiones_caja', 'gastos',
                           'movimientos_caja', 'membresias', 'organizaciones', 'concesiones_soporte',
                           'plantillas_credito'] loop
    execute format('drop trigger if exists zz_auditar on kuadra.%I', t);
    execute format('create trigger zz_auditar after insert or update on kuadra.%I
                    for each row execute function kuadra.auditar_fila()', t);
    execute format('alter table kuadra.%I enable always trigger zz_auditar', t);
  end loop;
end
$$;

-- clientes: solo columnas no personales (Habeas Data: la auditoria no se puede borrar).
drop trigger if exists zz_auditar on kuadra.clientes;
create trigger zz_auditar after insert or update on kuadra.clientes
  for each row execute function kuadra.auditar_fila(
    'id,org_id,ruta_id,calificacion,cupo,bloqueado,motivo_bloqueo,consentimiento_datos_en,consentimiento_version_politica');
alter table kuadra.clientes enable always trigger zz_auditar;

-- Recorre la cadena de la organizacion y comprueba secuencia contigua, enlace y hash.
-- Permitido a: admin de la organizacion, soporte con concesion vigente, o llamadas del
-- servidor (service_role / propietario, sin usuario autenticado).
create or replace function kuadra.verificar_cadena_auditoria(p_org uuid)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  r         record;
  v_prev    bytea := null;
  v_esperada bigint := 1;
begin
  if auth.uid() is not null
     and not (coalesce(kuadra.rol_en(p_org) = 'admin', false) or kuadra.soporte_activo(p_org)) then
    raise exception 'Sin permiso para verificar la auditoria de esta organizacion' using errcode = '42501';
  end if;

  for r in select * from kuadra.auditoria a where a.org_id = p_org order by a.secuencia loop
    if r.secuencia <> v_esperada then
      return false;
    end if;
    if r.hash_anterior is distinct from v_prev then
      return false;
    end if;
    if r.hash is distinct from kuadra.hash_auditoria(r.hash_anterior, r.org_id, r.secuencia, r.actor,
                                                     r.accion, r.tabla, r.fila_id, r.datos, r.creado_en) then
      return false;
    end if;
    v_prev := r.hash;
    v_esperada := v_esperada + 1;
  end loop;
  return true;
end
$$;

revoke all on function
  kuadra.hash_auditoria(bytea, uuid, bigint, uuid, text, text, uuid, jsonb, timestamptz),
  kuadra.auditoria_encadenar(), kuadra.auditar_fila(), kuadra.verificar_cadena_auditoria(uuid)
  from public, anon;
grant execute on function kuadra.verificar_cadena_auditoria(uuid) to authenticated, service_role;
