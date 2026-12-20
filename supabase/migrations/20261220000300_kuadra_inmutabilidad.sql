-- Kuadra de PascalIA - Etapa 1 / migracion 3: inmutabilidad del libro mayor.
-- Los triggers se marcan ENABLE ALWAYS: tampoco se saltan con session_replication_role=replica.
-- Solo se pueden evitar desactivandolos de forma explicita (ALTER TABLE ... DISABLE TRIGGER).
-- Idempotente.

-- ---------------------------------------------------------------------------
-- 1. Prohibido borrar / truncar tablas financieras y auditoria (tampoco service_role)
-- ---------------------------------------------------------------------------
create or replace function kuadra.bloquear_borrado()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'Prohibido % sobre kuadra.%: los registros financieros no se borran (use anulacion con motivo)',
    tg_op, tg_table_name using errcode = '55000';
end
$$;

-- La auditoria tampoco admite UPDATE.
create or replace function kuadra.bloquear_modificacion()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'Prohibido % sobre kuadra.%: el registro es inmutable', tg_op, tg_table_name
    using errcode = '55000';
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Sesion cerrada: no se insertan ni modifican pagos, gastos ni movimientos de caja.
--    Unica excepcion: verificar (aprobar/rechazar) un pago digital a cuenta del NEGOCIO,
--    que no altera el efectivo de la sesion cerrada.
-- ---------------------------------------------------------------------------
create or replace function kuadra.bloquear_sesion_cerrada()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_estado kuadra.estado_sesion_caja;
  -- referencia_normalizada es columna generada: en un trigger BEFORE aun no esta calculada.
  v_cols   text[] := array['estado_verificacion', 'verificado_por', 'verificado_en', 'motivo_rechazo',
                           'referencia_normalizada'];
begin
  -- FOR SHARE: si otra transaccion esta cerrando la sesion, esperamos y re-evaluamos el estado.
  select s.estado into v_estado
    from kuadra.sesiones_caja s
   where s.id = new.sesion_caja_id
     for share;
  if v_estado = 'cerrada' then
    if tg_op = 'UPDATE' and tg_table_name = 'pagos' then
      if to_jsonb(new) ->> 'cuenta_destino' = 'negocio'
         and (to_jsonb(new) - v_cols) = (to_jsonb(old) - v_cols) then
        return new;
      end if;
    end if;
    raise exception 'La sesion de caja esta cerrada: no se admite % en kuadra.%', tg_op, tg_table_name
      using errcode = '55000';
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Columnas inmutables: solo las listadas en TG_ARGV[0] (separadas por coma) pueden cambiar.
-- ---------------------------------------------------------------------------
create or replace function kuadra.proteger_columnas()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_mut  text[] := case when tg_nargs > 0 then string_to_array(tg_argv[0], ',') else array[]::text[] end;
  v_cols text;
begin
  if (to_jsonb(new) - v_mut) is distinct from (to_jsonb(old) - v_mut) then
    select string_agg(n.key, ', ') into v_cols
      from jsonb_each(to_jsonb(new) - v_mut) n
     where n.value is distinct from (to_jsonb(old) - v_mut) -> n.key;
    raise exception 'Columnas inmutables en kuadra.%: %', tg_table_name, coalesce(v_cols, '?')
      using errcode = '55000';
  end if;
  return new;
end
$$;

-- id y org_id nunca cambian (tablas sin otras restricciones de columnas).
create or replace function kuadra.proteger_identidad()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if to_jsonb(new) -> 'id' is distinct from to_jsonb(old) -> 'id'
     or to_jsonb(new) -> 'org_id' is distinct from to_jsonb(old) -> 'org_id' then
    raise exception 'id y org_id son inmutables en kuadra.%', tg_table_name using errcode = '55000';
  end if;
  return new;
end
$$;

-- Reglas de transicion de estado de los pagos: una vez verificado/rechazado/anulado, no hay vuelta atras.
create or replace function kuadra.pagos_transiciones()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.anulado_en is not null
     and (new.anulado_en, new.anulado_por, new.motivo_anulacion)
         is distinct from (old.anulado_en, old.anulado_por, old.motivo_anulacion) then
    raise exception 'Un pago anulado no se puede modificar' using errcode = '55000';
  end if;
  if old.estado_verificacion <> 'por_verificar'
     and (new.estado_verificacion, new.verificado_por, new.verificado_en, new.motivo_rechazo)
         is distinct from (old.estado_verificacion, old.verificado_por, old.verificado_en, old.motivo_rechazo) then
    raise exception 'La verificacion del pago ya esta resuelta (%)', old.estado_verificacion using errcode = '55000';
  end if;
  return new;
end
$$;

create or replace function kuadra.asignaciones_transiciones()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.revertida_en is not null
     and (new.revertida_en, new.revertida_por) is distinct from (old.revertida_en, old.revertida_por) then
    raise exception 'La asignacion ya fue revertida' using errcode = '55000';
  end if;
  return new;
end
$$;

create or replace function kuadra.sesiones_transiciones()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.estado = 'cerrada' then
    raise exception 'La sesion de caja esta cerrada y no se puede modificar' using errcode = '55000';
  end if;
  return new;
end
$$;

create or replace function kuadra.gastos_transiciones()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if (old.aprobado_en is not null or old.rechazado)
     and (new.aprobado_por, new.aprobado_en, new.rechazado)
         is distinct from (old.aprobado_por, old.aprobado_en, old.rechazado) then
    raise exception 'El gasto ya fue resuelto' using errcode = '55000';
  end if;
  return new;
end
$$;

-- La concesion de soporte solo se puede acortar.
create or replace function kuadra.concesiones_transiciones()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.hasta > old.hasta then
    raise exception 'Una concesion de soporte solo se puede acortar' using errcode = '55000';
  end if;
  return new;
end
$$;

-- Los clientes de campo no controlan el momento de sincronizacion: lo fija el servidor
-- (base de la ventana de anulacion). Solo aplica a los roles de la API.
create or replace function kuadra.forzar_synced_at()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.synced_at := now();
  end if;
  return new;
end
$$;

-- Si el gasto supera el tope diario del cobrador, exige aprobacion (decide el servidor).
create or replace function kuadra.gastos_requiere_aprobacion()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_tope  bigint;
  v_prev  bigint;
begin
  select m.tope_gasto_diario into v_tope
    from kuadra.membresias m where m.org_id = new.org_id and m.perfil_id = new.cobrador_id;
  if v_tope is not null then
    select coalesce(sum(g.monto), 0) into v_prev
      from kuadra.gastos g
     where g.sesion_caja_id = new.sesion_caja_id and g.cobrador_id = new.cobrador_id and not g.rechazado;
    if v_prev + new.monto > v_tope then
      new.requiere_aprobacion := true;
    end if;
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- Instalacion de triggers
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  -- DELETE / TRUNCATE prohibidos
  foreach t in array array['pagos', 'asignaciones_pago', 'cuotas', 'creditos', 'sesiones_caja',
                           'gastos', 'movimientos_caja', 'concesiones_soporte'] loop
    execute format('drop trigger if exists zz_no_delete on kuadra.%I', t);
    execute format('create trigger zz_no_delete before delete on kuadra.%I
                    for each row execute function kuadra.bloquear_borrado()', t);
    execute format('alter table kuadra.%I enable always trigger zz_no_delete', t);
    execute format('drop trigger if exists zz_no_truncate on kuadra.%I', t);
    execute format('create trigger zz_no_truncate before truncate on kuadra.%I
                    for each statement execute function kuadra.bloquear_borrado()', t);
    execute format('alter table kuadra.%I enable always trigger zz_no_truncate', t);
  end loop;

  -- auditoria: ni UPDATE ni DELETE ni TRUNCATE
  drop trigger if exists zz_no_modificar on kuadra.auditoria;
  create trigger zz_no_modificar before update or delete on kuadra.auditoria
    for each row execute function kuadra.bloquear_modificacion();
  alter table kuadra.auditoria enable always trigger zz_no_modificar;
  drop trigger if exists zz_no_truncate on kuadra.auditoria;
  create trigger zz_no_truncate before truncate on kuadra.auditoria
    for each statement execute function kuadra.bloquear_modificacion();
  alter table kuadra.auditoria enable always trigger zz_no_truncate;

  -- sesion cerrada
  foreach t in array array['pagos', 'gastos', 'movimientos_caja'] loop
    execute format('drop trigger if exists zz_sesion_cerrada on kuadra.%I', t);
    execute format('create trigger zz_sesion_cerrada before insert or update on kuadra.%I
                    for each row execute function kuadra.bloquear_sesion_cerrada()', t);
    execute format('alter table kuadra.%I enable always trigger zz_sesion_cerrada', t);
  end loop;

  -- sincronizacion: synced_at lo fija el servidor
  foreach t in array array['clientes', 'novedades_cliente', 'pagos', 'gastos', 'movimientos_caja'] loop
    execute format('drop trigger if exists forzar_synced_at on kuadra.%I', t);
    execute format('create trigger forzar_synced_at before insert on kuadra.%I
                    for each row execute function kuadra.forzar_synced_at()', t);
  end loop;

  -- id / org_id inmutables
  foreach t in array array['rutas', 'clientes', 'referencias_cliente', 'novedades_cliente',
                           'plantillas_credito', 'organizaciones', 'ruta_supervisores'] loop
    execute format('drop trigger if exists proteger_identidad on kuadra.%I', t);
    execute format('create trigger proteger_identidad before update on kuadra.%I
                    for each row execute function kuadra.proteger_identidad()', t);
  end loop;
end
$$;

-- Columnas inmutables por tabla (lista = columnas que SI pueden cambiar).
drop trigger if exists proteger_columnas on kuadra.pagos;
create trigger proteger_columnas before update on kuadra.pagos
  for each row execute function kuadra.proteger_columnas(
    'estado_verificacion,verificado_por,verificado_en,motivo_rechazo,anulado_en,anulado_por,motivo_anulacion,referencia_normalizada');
alter table kuadra.pagos enable always trigger proteger_columnas;

drop trigger if exists pagos_transiciones on kuadra.pagos;
create trigger pagos_transiciones before update on kuadra.pagos
  for each row execute function kuadra.pagos_transiciones();
alter table kuadra.pagos enable always trigger pagos_transiciones;

drop trigger if exists proteger_columnas on kuadra.cuotas;
create trigger proteger_columnas before update on kuadra.cuotas
  for each row execute function kuadra.proteger_columnas('');
alter table kuadra.cuotas enable always trigger proteger_columnas;

drop trigger if exists proteger_columnas on kuadra.asignaciones_pago;
create trigger proteger_columnas before update on kuadra.asignaciones_pago
  for each row execute function kuadra.proteger_columnas('revertida_en,revertida_por');
alter table kuadra.asignaciones_pago enable always trigger proteger_columnas;

drop trigger if exists asignaciones_transiciones on kuadra.asignaciones_pago;
create trigger asignaciones_transiciones before update on kuadra.asignaciones_pago
  for each row execute function kuadra.asignaciones_transiciones();
alter table kuadra.asignaciones_pago enable always trigger asignaciones_transiciones;

drop trigger if exists proteger_columnas on kuadra.creditos;
create trigger proteger_columnas before update on kuadra.creditos
  for each row execute function kuadra.proteger_columnas('estado,ruta_id');
alter table kuadra.creditos enable always trigger proteger_columnas;

drop trigger if exists proteger_columnas on kuadra.movimientos_caja;
create trigger proteger_columnas before update on kuadra.movimientos_caja
  for each row execute function kuadra.proteger_columnas('');
alter table kuadra.movimientos_caja enable always trigger proteger_columnas;

drop trigger if exists proteger_columnas on kuadra.gastos;
create trigger proteger_columnas before update on kuadra.gastos
  for each row execute function kuadra.proteger_columnas('aprobado_por,aprobado_en,rechazado');
alter table kuadra.gastos enable always trigger proteger_columnas;

drop trigger if exists gastos_transiciones on kuadra.gastos;
create trigger gastos_transiciones before update on kuadra.gastos
  for each row execute function kuadra.gastos_transiciones();
alter table kuadra.gastos enable always trigger gastos_transiciones;

drop trigger if exists gastos_requiere_aprobacion on kuadra.gastos;
create trigger gastos_requiere_aprobacion before insert on kuadra.gastos
  for each row execute function kuadra.gastos_requiere_aprobacion();

drop trigger if exists proteger_columnas on kuadra.sesiones_caja;
create trigger proteger_columnas before update on kuadra.sesiones_caja
  for each row execute function kuadra.proteger_columnas(
    'estado,base_inicial,arqueo_ciego,efectivo_contado,efectivo_esperado,diferencia,cerrada_por,cerrada_en');
alter table kuadra.sesiones_caja enable always trigger proteger_columnas;

drop trigger if exists sesiones_transiciones on kuadra.sesiones_caja;
create trigger sesiones_transiciones before update on kuadra.sesiones_caja
  for each row execute function kuadra.sesiones_transiciones();
alter table kuadra.sesiones_caja enable always trigger sesiones_transiciones;

drop trigger if exists proteger_columnas on kuadra.membresias;
create trigger proteger_columnas before update on kuadra.membresias
  for each row execute function kuadra.proteger_columnas('rol,activo,tope_gasto_diario,tope_credito');

drop trigger if exists proteger_columnas on kuadra.concesiones_soporte;
create trigger proteger_columnas before update on kuadra.concesiones_soporte
  for each row execute function kuadra.proteger_columnas('hasta');
alter table kuadra.concesiones_soporte enable always trigger proteger_columnas;

drop trigger if exists concesiones_transiciones on kuadra.concesiones_soporte;
create trigger concesiones_transiciones before update on kuadra.concesiones_soporte
  for each row execute function kuadra.concesiones_transiciones();
alter table kuadra.concesiones_soporte enable always trigger concesiones_transiciones;

-- Las funciones de trigger no se ejecutan directamente.
revoke all on function
  kuadra.bloquear_borrado(), kuadra.bloquear_modificacion(), kuadra.bloquear_sesion_cerrada(),
  kuadra.proteger_columnas(), kuadra.proteger_identidad(), kuadra.pagos_transiciones(),
  kuadra.asignaciones_transiciones(), kuadra.sesiones_transiciones(), kuadra.gastos_transiciones(),
  kuadra.concesiones_transiciones(), kuadra.forzar_synced_at(), kuadra.gastos_requiere_aprobacion()
  from public, anon;
