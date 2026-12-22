-- Kuadra de PascalIA - Etapa 5 / migracion 800: cierre de caja, precierre, arqueo ciego, congelamiento
-- y cuenta corriente del cobrador. Idempotente. Solo schema kuadra.
--
-- Decisiones (ver docs/CAJA.md):
--  * El estado "precierre" es el valor 'precerrada' que ya existe en estado_sesion_caja (migracion 100):
--    no hace falta ALTER TYPE.
--  * Pagos y gastos que suben despues del precierre: el cobrador solo puede registrar lo que creo
--    (reloj del telefono) antes del precierre; la caja aun no esta cerrada y el esperado se recalcula.
--  * Entregas parciales del cobrador quedan 'por_confirmar' y solo restan cuando admin/supervisor
--    confirma que recibio el dinero. No se puede cerrar con entregas sin resolver.
--  * Rechazo posterior al cierre de un digital a cuenta del cobrador: revierte el abono y crea un CARGO
--    en kuadra.cuenta_cobrador. El arqueo cerrado no se toca.

-- ---------------------------------------------------------------------------
-- 1. Columnas nuevas
-- ---------------------------------------------------------------------------
alter table kuadra.sesiones_caja add column if not exists efectivo_declarado bigint check (efectivo_declarado >= 0);
alter table kuadra.sesiones_caja add column if not exists precierre_id uuid;
alter table kuadra.sesiones_caja add column if not exists precierre_en timestamptz;
-- Hora del telefono al precerrar: se compara con client_created_at (mismo reloj).
alter table kuadra.sesiones_caja add column if not exists precierre_cliente_en timestamptz;
alter table kuadra.sesiones_caja add column if not exists tratamiento_diferencia text
  check (tratamiento_diferencia in ('descuento_cobrador', 'novedad_justificada', 'sobrante'));
alter table kuadra.sesiones_caja add column if not exists nota_cierre text;
-- Foto de cada termino de la ecuacion al cerrar (un rechazo posterior no la cambia).
alter table kuadra.sesiones_caja add column if not exists cierre_terminos jsonb;

-- Estructural (arqueo ciego): sin cierre no existe esperado ni diferencia que leer.
alter table kuadra.sesiones_caja drop constraint if exists sesiones_sin_cierre_chk;
alter table kuadra.sesiones_caja add constraint sesiones_sin_cierre_chk check (
  estado = 'cerrada'
  or (efectivo_contado is null and efectivo_esperado is null and diferencia is null
      and tratamiento_diferencia is null and cierre_terminos is null));

alter table kuadra.movimientos_caja add column if not exists estado_confirmacion text not null default 'confirmado'
  check (estado_confirmacion in ('confirmado', 'por_confirmar', 'rechazado'));
alter table kuadra.movimientos_caja add column if not exists confirmado_por uuid references kuadra.perfiles (id);
alter table kuadra.movimientos_caja add column if not exists confirmado_en timestamptz;
alter table kuadra.movimientos_caja add column if not exists motivo_rechazo text;

alter table kuadra.rutas add column if not exists tope_gasto_diario bigint check (tope_gasto_diario >= 0);
grant update (tope_gasto_diario) on kuadra.rutas to authenticated;

drop trigger if exists proteger_columnas on kuadra.sesiones_caja;
create trigger proteger_columnas before update on kuadra.sesiones_caja
  for each row execute function kuadra.proteger_columnas(
    'estado,base_inicial,arqueo_ciego,efectivo_contado,efectivo_esperado,diferencia,cerrada_por,cerrada_en,efectivo_declarado,precierre_id,precierre_en,precierre_cliente_en,tratamiento_diferencia,nota_cierre,cierre_terminos');
alter table kuadra.sesiones_caja enable always trigger proteger_columnas;

drop trigger if exists proteger_columnas on kuadra.movimientos_caja;
create trigger proteger_columnas before update on kuadra.movimientos_caja
  for each row execute function kuadra.proteger_columnas('estado_confirmacion,confirmado_por,confirmado_en,motivo_rechazo');
alter table kuadra.movimientos_caja enable always trigger proteger_columnas;

-- ---------------------------------------------------------------------------
-- 2. Transiciones y congelamiento
-- ---------------------------------------------------------------------------
create or replace function kuadra.sesiones_transiciones()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.estado = 'cerrada' then
    raise exception 'La sesion de caja esta cerrada y no se puede modificar' using errcode = '55000';
  end if;
  if old.estado = 'precerrada' and new.estado = 'abierta' then
    raise exception 'Una caja en precierre no vuelve a abrirse' using errcode = '55000';
  end if;
  return new;
end
$$;

create or replace function kuadra.movimientos_transiciones()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.estado_confirmacion <> 'por_confirmar' then
    raise exception 'La entrega ya fue resuelta' using errcode = '55000';
  end if;
  return new;
end
$$;

drop trigger if exists movimientos_transiciones on kuadra.movimientos_caja;
create trigger movimientos_transiciones before update on kuadra.movimientos_caja
  for each row execute function kuadra.movimientos_transiciones();
alter table kuadra.movimientos_caja enable always trigger movimientos_transiciones;

-- La entrega parcial que registra un cobrador queda por confirmar, diga lo que diga la solicitud.
create or replace function kuadra.movimientos_confirmacion()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.motivo_rechazo := null;
  if new.tipo = 'entrega_parcial' and kuadra.rol_en(new.org_id) = 'cobrador' then
    new.estado_confirmacion := 'por_confirmar';
    new.confirmado_por := null;
    new.confirmado_en := null;
  else
    new.estado_confirmacion := 'confirmado';
    new.confirmado_por := auth.uid();
    new.confirmado_en := now();
  end if;
  return new;
end
$$;

drop trigger if exists movimientos_confirmacion on kuadra.movimientos_caja;
create trigger movimientos_confirmacion before insert on kuadra.movimientos_caja
  for each row execute function kuadra.movimientos_confirmacion();
alter table kuadra.movimientos_caja enable always trigger movimientos_confirmacion;

-- Sesion cerrada: nada entra ni cambia. Unica excepcion: resolver la verificacion de un pago digital
-- pendiente (cuenta del negocio o del cobrador), que no toca el arqueo guardado.
-- Precierre: el cobrador solo sube lo que creo antes de precerrar.
-- Un reintento de algo que ya se guardo (mismo id) no es un registro nuevo: se deja pasar para que
-- ON CONFLICT (id) DO NOTHING lo ignore.
create or replace function kuadra.bloquear_sesion_cerrada()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_ses    kuadra.sesiones_caja%rowtype;
  v_existe boolean;
  v_corte  timestamptz;
  -- referencia_normalizada es columna generada: en un trigger BEFORE aun no esta calculada.
  v_cols   text[] := array['estado_verificacion', 'verificado_por', 'verificado_en', 'motivo_rechazo',
                           'referencia_normalizada'];
begin
  -- FOR SHARE: si otra transaccion esta cerrando la sesion, esperamos y re-evaluamos el estado.
  select * into v_ses from kuadra.sesiones_caja s where s.id = new.sesion_caja_id for share;
  if v_ses.id is null or v_ses.estado = 'abierta' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    execute format('select exists (select 1 from kuadra.%I where id = $1)', tg_table_name)
      into v_existe using new.id;
    if v_existe then
      return new;
    end if;
  end if;
  if v_ses.estado = 'cerrada' then
    if tg_op = 'UPDATE' and tg_table_name = 'pagos' then
      if to_jsonb(old) ->> 'estado_verificacion' = 'por_verificar'
         and to_jsonb(old) ->> 'anulado_en' is null
         and (to_jsonb(new) - v_cols) = (to_jsonb(old) - v_cols) then
        return new;
      end if;
    end if;
    raise exception 'La sesion de caja esta cerrada: no se admite % en kuadra.%', tg_op, tg_table_name
      using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' and kuadra.rol_en(new.org_id) = 'cobrador' then
    v_corte := coalesce(v_ses.precierre_cliente_en, v_ses.precierre_en);
    if v_corte is null
       or coalesce((to_jsonb(new) ->> 'client_created_at')::timestamptz, clock_timestamp()) > v_corte then
      raise exception 'La caja ya está en precierre: no se registran cobros, gastos ni entregas en esta jornada'
        using errcode = 'P0001';
    end if;
  end if;
  return new;
end
$$;

-- El estado de la sesion lo decide el trigger anterior (mensaje claro y reintentos idempotentes):
-- se quita de las politicas la comprobacion que rechazaba tambien lo creado antes del precierre.
drop policy if exists pagos_ins on kuadra.pagos;
create policy pagos_ins on kuadra.pagos for insert to authenticated
  with check (
    kuadra.tiene_rol(org_id, array['admin', 'supervisor', 'cobrador']::kuadra.rol_miembro[])
    and kuadra.ruta_visible(org_id, ruta_id)
    and (kuadra.rol_en(org_id) <> 'cobrador' or (cobrador_id = auth.uid() and origen = 'campo'))
    and metodo <> 'compensacion'
    and estado_verificacion in ('no_aplica', 'por_verificar')
    and verificado_por is null and verificado_en is null and motivo_rechazo is null
    and anulado_en is null and anulado_por is null and motivo_anulacion is null
    and exists (select 1 from kuadra.creditos cr
                where cr.org_id = pagos.org_id and cr.id = pagos.credito_id and cr.ruta_id = pagos.ruta_id));

drop policy if exists gastos_ins on kuadra.gastos;
create policy gastos_ins on kuadra.gastos for insert to authenticated
  with check (
    kuadra.tiene_rol(org_id, array['admin', 'supervisor', 'cobrador']::kuadra.rol_miembro[])
    and kuadra.ruta_visible(org_id, ruta_id)
    and (kuadra.rol_en(org_id) <> 'cobrador' or cobrador_id = auth.uid())
    and aprobado_por is null and aprobado_en is null and not rechazado);

drop policy if exists movimientos_ins on kuadra.movimientos_caja;
create policy movimientos_ins on kuadra.movimientos_caja for insert to authenticated
  with check (
    kuadra.ruta_visible(org_id, ruta_id)
    and creado_por = auth.uid()
    and (
      (kuadra.rol_en(org_id) = 'cobrador' and tipo = 'entrega_parcial')
      or (kuadra.rol_en(org_id) in ('admin', 'supervisor')
          and tipo in ('inyeccion', 'entrega_parcial', 'desembolso_credito'))));

-- Tope de gasto diario: el de la ruta; si no hay, el de la persona; si no, el de la organizacion.
create or replace function kuadra.tope_gasto_de(p_org uuid, p_ruta uuid, p_cobrador uuid)
returns bigint
language sql stable security definer set search_path = ''
as $$
  -- Solo para miembros de la organizacion (o llamadas del servidor, sin usuario).
  select case when auth.uid() is not null and kuadra.rol_en(p_org) is null then null else coalesce(
    (select r.tope_gasto_diario from kuadra.rutas r where r.org_id = p_org and r.id = p_ruta),
    (select m.tope_gasto_diario from kuadra.membresias m where m.org_id = p_org and m.perfil_id = p_cobrador),
    (select case when o.config ->> 'tope_gasto_diario' ~ '^[0-9]{1,15}$'
                 then (o.config ->> 'tope_gasto_diario')::bigint end
       from kuadra.organizaciones o where o.id = p_org)) end
$$;

create or replace function kuadra.gastos_requiere_aprobacion()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_tope  bigint;
  v_prev  bigint;
begin
  -- Reintento de un gasto ya guardado: no se vuelve a sumar (ON CONFLICT lo ignora).
  if exists (select 1 from kuadra.gastos g where g.id = new.id) then
    new.requiere_aprobacion := (select g.requiere_aprobacion from kuadra.gastos g where g.id = new.id);
    new.foto_recibo_path := (select g.foto_recibo_path from kuadra.gastos g where g.id = new.id);
    return new;
  end if;
  v_tope := kuadra.tope_gasto_de(new.org_id, new.ruta_id, new.cobrador_id);
  if v_tope is not null then
    select coalesce(sum(g.monto), 0) into v_prev
      from kuadra.gastos g
     where g.org_id = new.org_id and g.sesion_caja_id = new.sesion_caja_id
       and g.cobrador_id = new.cobrador_id and not g.rechazado;
    if v_prev + new.monto > v_tope then
      new.requiere_aprobacion := true;
    end if;
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Cuenta corriente del cobrador (solo se agregan filas)
--    cargo = el cobrador debe; abono = paga, se le condona o se le reintegra.
--    saldo = cargos - abonos (negativo: la empresa le debe al cobrador).
-- ---------------------------------------------------------------------------
create table if not exists kuadra.cuenta_cobrador (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references kuadra.organizaciones (id),
  cobrador_id     uuid not null,
  tipo            text not null check (tipo in ('cargo', 'abono')),
  origen          text not null,
  monto           bigint not null check (monto > 0),
  sesion_caja_id  uuid,
  pago_id         uuid,
  motivo          text not null check (length(btrim(motivo)) > 0),
  creado_por      uuid references kuadra.perfiles (id),
  creado_en       timestamptz not null default clock_timestamp(),
  constraint cuenta_origen_chk check (
    (tipo = 'cargo' and origen in ('faltante_arqueo', 'cargo_manual'))
    or (tipo = 'abono' and origen in ('abono_cobrador', 'condonacion', 'reintegro_rechazo_post_cierre'))),
  constraint cuenta_cobrador_fk foreign key (org_id, cobrador_id)
    references kuadra.membresias (org_id, perfil_id),
  constraint cuenta_sesion_fk foreign key (org_id, sesion_caja_id) references kuadra.sesiones_caja (org_id, id),
  constraint cuenta_pago_fk foreign key (org_id, pago_id) references kuadra.pagos (org_id, id)
);
create index if not exists cuenta_cobrador_idx on kuadra.cuenta_cobrador (org_id, cobrador_id, creado_en);
create unique index if not exists cuenta_faltante_uq on kuadra.cuenta_cobrador (sesion_caja_id)
  where origen = 'faltante_arqueo';
create unique index if not exists cuenta_reintegro_uq on kuadra.cuenta_cobrador (pago_id)
  where origen = 'reintegro_rechazo_post_cierre';

alter table kuadra.cuenta_cobrador enable row level security;
alter table kuadra.cuenta_cobrador force row level security;
do $$
begin
  drop policy if exists dueno_migraciones on kuadra.cuenta_cobrador;
  execute format('create policy dueno_migraciones on kuadra.cuenta_cobrador as permissive for all to %I using (true) with check (true)',
                 current_user);
end
$$;

-- Quien ve la cuenta de un cobrador: admin; supervisor de alguna de sus rutas; el propio cobrador.
create or replace function kuadra.cuenta_visible(p_org uuid, p_cobrador uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select case kuadra.rol_en(p_org)
    when 'admin' then true
    when 'cobrador' then p_cobrador = auth.uid()
    when 'supervisor' then exists (
      select 1 from kuadra.ruta_supervisores rs
       where rs.org_id = p_org and rs.perfil_id = auth.uid()
         and (exists (select 1 from kuadra.rutas r
                       where r.org_id = p_org and r.id = rs.ruta_id and r.cobrador_id = p_cobrador)
              or exists (select 1 from kuadra.sesiones_caja s
                          where s.org_id = p_org and s.ruta_id = rs.ruta_id and s.cobrador_id = p_cobrador)))
    else false
  end
$$;

drop policy if exists cuenta_sel on kuadra.cuenta_cobrador;
create policy cuenta_sel on kuadra.cuenta_cobrador for select to authenticated
  using (kuadra.cuenta_visible(org_id, cobrador_id) or kuadra.soporte_activo(org_id));

revoke all on kuadra.cuenta_cobrador from public, anon, authenticated;
grant select on kuadra.cuenta_cobrador to authenticated;
grant all on kuadra.cuenta_cobrador to service_role;

drop trigger if exists zz_no_delete on kuadra.cuenta_cobrador;
create trigger zz_no_delete before delete on kuadra.cuenta_cobrador
  for each row execute function kuadra.bloquear_borrado();
alter table kuadra.cuenta_cobrador enable always trigger zz_no_delete;
drop trigger if exists zz_no_truncate on kuadra.cuenta_cobrador;
create trigger zz_no_truncate before truncate on kuadra.cuenta_cobrador
  for each statement execute function kuadra.bloquear_borrado();
alter table kuadra.cuenta_cobrador enable always trigger zz_no_truncate;
drop trigger if exists zz_no_modificar on kuadra.cuenta_cobrador;
create trigger zz_no_modificar before update on kuadra.cuenta_cobrador
  for each row execute function kuadra.bloquear_modificacion();
alter table kuadra.cuenta_cobrador enable always trigger zz_no_modificar;
drop trigger if exists zz_auditar on kuadra.cuenta_cobrador;
create trigger zz_auditar after insert on kuadra.cuenta_cobrador
  for each row execute function kuadra.auditar_fila();
alter table kuadra.cuenta_cobrador enable always trigger zz_auditar;

create or replace view kuadra.saldos_cobrador
with (security_invoker = true) as
select c.org_id, c.cobrador_id,
       coalesce(sum(c.monto) filter (where c.tipo = 'cargo'), 0)::bigint as cargos,
       coalesce(sum(c.monto) filter (where c.tipo = 'abono'), 0)::bigint as abonos,
       (coalesce(sum(c.monto) filter (where c.tipo = 'cargo'), 0)
        - coalesce(sum(c.monto) filter (where c.tipo = 'abono'), 0))::bigint as saldo
  from kuadra.cuenta_cobrador c
 group by c.org_id, c.cobrador_id;
revoke all on kuadra.saldos_cobrador from public, anon, authenticated;
grant select on kuadra.saldos_cobrador to authenticated, service_role;

-- Reintegro por el rechazo, con la caja ya cerrada, de un digital que entro a la cuenta del cobrador.
-- Ese valor conto como efectivo que el debia entregar. Si respondio por el (lo entrego o se le
-- descontó como faltante), al volverse deuda del cliente hay que devolverselo: ABONO a su favor.
-- La parte de un faltante que se justifico NO la puso, asi que no se le reintegra. Ese faltante
-- justificado se consume una sola vez entre todos los rechazos posteriores de la misma sesion:
--   reintegro = max(0, previos + monto - F) - max(0, previos - F)
-- (F = faltante justificado; previos = digitales del cobrador ya rechazados despues del cierre).
-- Nunca genera cargos y no toca el arqueo.
create or replace function kuadra.reintegro_interno(p_pago_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_pago    kuadra.pagos%rowtype;
  v_ses     kuadra.sesiones_caja%rowtype;
  v_falta   bigint;
  v_just    bigint := 0;
  v_previos bigint;
  v_re      bigint;
begin
  select * into v_pago from kuadra.pagos x where x.id = p_pago_id;
  select * into v_ses from kuadra.sesiones_caja s where s.id = v_pago.sesion_caja_id;
  if v_ses.id is null or v_ses.estado <> 'cerrada' or v_pago.metodo <> 'digital'
     or v_pago.cuenta_destino is distinct from 'cobrador' then
    return jsonb_build_object('aplica', false, 'reintegro', 0);
  end if;
  v_falta := greatest(0, -coalesce(v_ses.diferencia, 0));
  if v_ses.tratamiento_diferencia is distinct from 'descuento_cobrador' then
    v_just := v_falta;
  end if;
  select coalesce(sum(x.monto), 0) into v_previos
    from kuadra.pagos x
   where x.org_id = v_pago.org_id and x.sesion_caja_id = v_ses.id and x.id <> v_pago.id
     and x.metodo = 'digital' and x.cuenta_destino = 'cobrador' and x.anulado_en is null
     and x.estado_verificacion = 'rechazado' and x.verificado_en >= v_ses.cerrada_en;
  v_re := greatest(0, v_previos + v_pago.monto - v_just) - greatest(0, v_previos - v_just);
  return jsonb_build_object(
    'aplica', true, 'reintegro', v_re, 'monto', v_pago.monto, 'faltante', v_falta,
    'justificado', v_pago.monto - v_re, 'tratamiento', v_ses.tratamiento_diferencia,
    'cobrador_id', v_ses.cobrador_id, 'sesion_caja_id', v_ses.id);
end
$$;

-- La propuesta que ve quien va a rechazar, antes de confirmar.
create or replace function kuadra.proponer_reintegro(p_pago_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_pago kuadra.pagos%rowtype;
  v_rol  kuadra.rol_miembro;
begin
  select * into v_pago from kuadra.pagos x where x.id = p_pago_id;
  v_rol := kuadra.rol_en(v_pago.org_id);
  if auth.uid() is null or v_pago.id is null or v_rol is null or v_rol not in ('admin', 'supervisor')
     or not kuadra.ruta_visible(v_pago.org_id, v_pago.ruta_id) then
    raise exception 'Pago no encontrado o sin permiso' using errcode = '42501';
  end if;
  return kuadra.reintegro_interno(p_pago_id);
end
$$;

-- verificar_pago de la migracion 200 con la confirmacion del reintegro:
--   p_reintegro = el valor propuesto (lo registra) o 0 con p_motivo_sin_reintegro (sin movimiento).
drop function if exists kuadra.verificar_pago(uuid, boolean, text);
create or replace function kuadra.verificar_pago(
  p_pago_id uuid, p_aprobar boolean, p_motivo text default null,
  p_reintegro bigint default null, p_motivo_sin_reintegro text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_pago  kuadra.pagos%rowtype;
  v_rol   kuadra.rol_miembro;
  v_n     integer := 0;
  v_prop  jsonb := '{}'::jsonb;
  v_re    bigint := 0;
  v_sin   text := nullif(btrim(coalesce(p_motivo_sin_reintegro, '')), '');
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p_aprobar is null then
    raise exception 'Debe indicar si aprueba o rechaza' using errcode = '22023';
  end if;
  if not p_aprobar and (p_motivo is null or btrim(p_motivo) = '') then
    raise exception 'El motivo de rechazo es obligatorio' using errcode = '22023';
  end if;

  select * into v_pago from kuadra.pagos where id = p_pago_id for update;
  if not found then
    raise exception 'Pago no encontrado o sin permiso' using errcode = '42501';
  end if;
  v_rol := kuadra.rol_en(v_pago.org_id);
  if v_rol is null or v_rol not in ('admin', 'supervisor') or not kuadra.ruta_visible(v_pago.org_id, v_pago.ruta_id) then
    raise exception 'Pago no encontrado o sin permiso' using errcode = '42501';
  end if;
  if v_pago.metodo <> 'digital' or v_pago.estado_verificacion <> 'por_verificar' or v_pago.anulado_en is not null then
    raise exception 'El pago no esta pendiente de verificacion' using errcode = '55000';
  end if;

  if p_aprobar then
    update kuadra.pagos
       set estado_verificacion = 'verificado', verificado_por = v_uid, verificado_en = now()
     where id = v_pago.id;
  else
    -- Serializa los rechazos de una misma jornada (el faltante justificado se consume una vez).
    perform 1 from kuadra.sesiones_caja s where s.id = v_pago.sesion_caja_id for update;
    v_prop := kuadra.reintegro_interno(v_pago.id);
    v_re := coalesce((v_prop ->> 'reintegro')::bigint, 0);
    if v_re > 0 then
      if v_rol <> 'admin' then
        raise exception 'La caja ya está cerrada: este rechazo y su reintegro los confirma un administrador: sin permiso'
          using errcode = '42501';
      end if;
      if p_reintegro is null then
        raise exception 'Confirma el reintegro al cobrador (%) o elige sin movimiento', v_re using errcode = '22023';
      end if;
      if p_reintegro = 0 then
        if v_sin is null then
          raise exception 'Para no registrar el reintegro escribe el motivo' using errcode = '22023';
        end if;
      elsif p_reintegro <> v_re then
        raise exception 'La propuesta de reintegro cambió a %: revísala', v_re using errcode = 'P0001';
      end if;
    elsif coalesce(p_reintegro, 0) <> 0 then
      raise exception 'La propuesta de reintegro cambió a 0: revísala' using errcode = 'P0001';
    end if;

    update kuadra.pagos
       set estado_verificacion = 'rechazado', verificado_por = v_uid, verificado_en = now(),
           motivo_rechazo = btrim(p_motivo)
     where id = v_pago.id;
    update kuadra.asignaciones_pago
       set revertida_en = now(), revertida_por = v_uid
     where pago_id = v_pago.id and revertida_en is null;
    get diagnostics v_n = row_count;

    if v_re > 0 and p_reintegro = v_re then
      insert into kuadra.cuenta_cobrador (org_id, cobrador_id, tipo, origen, monto, sesion_caja_id, pago_id,
                                          motivo, creado_por)
      values (v_pago.org_id, (v_prop ->> 'cobrador_id')::uuid, 'abono', 'reintegro_rechazo_post_cierre', v_re,
              v_pago.sesion_caja_id, v_pago.id,
              'Reintegro por pago rechazado después del cierre: ' || btrim(p_motivo), v_uid);
    end if;
  end if;

  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_pago.org_id, v_uid, case when p_aprobar then 'verificar_pago' else 'rechazar_pago' end,
          'pagos', v_pago.id,
          jsonb_build_object('motivo', btrim(p_motivo), 'rol', v_rol, 'monto', v_pago.monto,
                             'asignaciones_revertidas', v_n)
          || case when v_re > 0 then
               jsonb_build_object('reintegro_propuesto', v_re, 'reintegro', p_reintegro,
                                  'motivo_sin_reintegro', case when p_reintegro = 0 then v_sin end)
             else '{}'::jsonb end);
end
$$;

-- ---------------------------------------------------------------------------
-- 4. La ecuacion (uso interno)
--    esperado = base + inyecciones + efectivo + digital a cuenta del cobrador
--               - desembolsos en efectivo - gastos aprobados - entregas confirmadas
-- ---------------------------------------------------------------------------
create or replace function kuadra.terminos_caja(p_sesion uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with s as (select * from kuadra.sesiones_caja where id = p_sesion),
  m as (
    select coalesce(sum(x.monto) filter (where x.tipo = 'inyeccion'), 0)::bigint as iny,
           coalesce(sum(x.monto) filter (where x.tipo = 'desembolso_credito'), 0)::bigint as des,
           coalesce(sum(x.monto) filter (where x.tipo = 'entrega_parcial'
                                           and x.estado_confirmacion = 'confirmado'), 0)::bigint as ent
      from s join kuadra.movimientos_caja x on x.org_id = s.org_id and x.sesion_caja_id = s.id),
  p as (
    select coalesce(sum(x.monto) filter (where x.metodo = 'efectivo'), 0)::bigint as efe,
           coalesce(sum(x.monto) filter (where x.metodo = 'digital' and x.cuenta_destino = 'cobrador'), 0)::bigint as dig
      from s join kuadra.pagos x on x.org_id = s.org_id and x.sesion_caja_id = s.id
     where x.anulado_en is null and x.estado_verificacion <> 'rechazado'),
  g as (
    select coalesce(sum(x.monto), 0)::bigint as gas
      from s join kuadra.gastos x on x.org_id = s.org_id and x.sesion_caja_id = s.id
     where not x.rechazado and (not x.requiere_aprobacion or x.aprobado_en is not null))
  select jsonb_build_object(
    'base_inicial', s.base_inicial, 'inyecciones', m.iny, 'efectivo', p.efe, 'digital_cobrador', p.dig,
    'desembolsos', m.des, 'gastos_aprobados', g.gas, 'entregas_parciales', m.ent,
    'esperado', s.base_inicial + m.iny + p.efe + p.dig - m.des - g.gas - m.ent)
  from s, m, p, g
$$;

create or replace function kuadra.pendientes_caja(p_sesion uuid)
returns table (gastos integer, entregas integer, digitales integer, digitales_monto bigint)
language sql stable security definer set search_path = ''
as $$
  with s as (select org_id, id from kuadra.sesiones_caja where id = p_sesion)
  select
    (select count(*)::int from s join kuadra.gastos g on g.org_id = s.org_id and g.sesion_caja_id = s.id
      where g.requiere_aprobacion and g.aprobado_en is null and not g.rechazado),
    (select count(*)::int from s join kuadra.movimientos_caja m on m.org_id = s.org_id and m.sesion_caja_id = s.id
      where m.estado_confirmacion = 'por_confirmar'),
    (select count(*)::int from s join kuadra.pagos p on p.org_id = s.org_id and p.sesion_caja_id = s.id
      where p.estado_verificacion = 'por_verificar' and p.anulado_en is null),
    (select coalesce(sum(p.monto), 0)::bigint from s join kuadra.pagos p on p.org_id = s.org_id and p.sesion_caja_id = s.id
      where p.estado_verificacion = 'por_verificar' and p.anulado_en is null)
$$;

create or replace function kuadra.hoy_de(p_org uuid)
returns date
language sql stable security definer set search_path = ''
as $$
  select (now() at time zone o.zona_horaria)::date from kuadra.organizaciones o where o.id = p_org
$$;

-- ---------------------------------------------------------------------------
-- 5. Abrir caja (admin / supervisor de la ruta). Idempotente por ruta y fecha.
-- ---------------------------------------------------------------------------
create or replace function kuadra.abrir_caja(p_ruta_id uuid, p_base bigint default 0, p_fecha date default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_ruta  kuadra.rutas%rowtype;
  v_rol   kuadra.rol_miembro;
  v_fecha date;
  v_ses   kuadra.sesiones_caja%rowtype;
  v_ciego boolean;
  v_nueva uuid;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  select * into v_ruta from kuadra.rutas r where r.id = p_ruta_id;
  v_rol := kuadra.rol_en(v_ruta.org_id);
  if v_ruta.id is null or v_rol is null or v_rol not in ('admin', 'supervisor')
     or not kuadra.ruta_visible(v_ruta.org_id, v_ruta.id) then
    raise exception 'Ruta no encontrada o sin permiso' using errcode = '42501';
  end if;
  if p_base is null or p_base < 0 then
    raise exception 'La base debe ser un entero >= 0' using errcode = '22023';
  end if;
  v_fecha := coalesce(p_fecha, kuadra.hoy_de(v_ruta.org_id));
  if v_fecha > kuadra.hoy_de(v_ruta.org_id) then
    raise exception 'No se abre la caja de una fecha futura' using errcode = '22023';
  end if;

  select * into v_ses from kuadra.sesiones_caja s where s.ruta_id = v_ruta.id and s.fecha = v_fecha;
  if v_ses.id is null then
    if not v_ruta.activa then
      raise exception 'La ruta no esta activa' using errcode = '55000';
    end if;
    if v_ruta.cobrador_id is null or not exists (
         select 1 from kuadra.membresias m
          where m.org_id = v_ruta.org_id and m.perfil_id = v_ruta.cobrador_id and m.activo) then
      raise exception 'La ruta % no tiene un cobrador activo', v_ruta.nombre using errcode = '55000';
    end if;
    select coalesce(o.config ->> 'arqueo_ciego', 'false') = 'true' into v_ciego
      from kuadra.organizaciones o where o.id = v_ruta.org_id;
    insert into kuadra.sesiones_caja (org_id, ruta_id, cobrador_id, fecha, base_inicial, arqueo_ciego)
    values (v_ruta.org_id, v_ruta.id, v_ruta.cobrador_id, v_fecha, p_base, v_ciego)
    on conflict (ruta_id, fecha) do nothing
    returning id into v_nueva;
    select * into v_ses from kuadra.sesiones_caja s where s.ruta_id = v_ruta.id and s.fecha = v_fecha;
    if v_nueva is not null then
      insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
      values (v_ruta.org_id, v_uid, 'abrir_caja', 'sesiones_caja', v_ses.id,
              jsonb_build_object('base_inicial', p_base, 'fecha', v_fecha, 'rol', v_rol));
    end if;
  end if;
  return jsonb_build_object('sesion_id', v_ses.id, 'ruta_id', v_ses.ruta_id, 'fecha', v_ses.fecha,
                            'estado', v_ses.estado, 'base_inicial', v_ses.base_inicial,
                            'creada', v_nueva is not null);
end
$$;

-- p_bases = [{"ruta_id": uuid, "base": entero}, ...]. Todo o nada.
create or replace function kuadra.abrir_cajas_del_dia(p_org_id uuid, p_bases jsonb, p_fecha date default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  e        jsonb;
  v_salida jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_bases) is distinct from 'array' then
    raise exception 'p_bases debe ser una lista de {ruta_id, base}' using errcode = '22023';
  end if;
  if not kuadra.tiene_rol(p_org_id, array['admin', 'supervisor']::kuadra.rol_miembro[]) then
    raise exception 'Sin permiso para abrir cajas' using errcode = '42501';
  end if;
  for e in select value from jsonb_array_elements(p_bases) loop
    if coalesce(e ->> 'base', '') !~ '^[0-9]{1,15}$' then
      raise exception 'La base debe ser un entero >= 0' using errcode = '22023';
    end if;
    if not exists (select 1 from kuadra.rutas r
                    where r.org_id = p_org_id and r.id = (e ->> 'ruta_id')::uuid) then
      raise exception 'Ruta no encontrada o sin permiso' using errcode = '42501';
    end if;
    v_salida := v_salida || jsonb_build_array(
      kuadra.abrir_caja((e ->> 'ruta_id')::uuid, (e ->> 'base')::bigint, p_fecha));
  end loop;
  return v_salida;
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Movimientos durante el dia
--    p = { id, sesion_caja_id, tipo: 'inyeccion'|'entrega_parcial', monto, nota?, client_created_at?,
--          dispositivo_id?, lat?, lng? }
-- ---------------------------------------------------------------------------
create or replace function kuadra.registrar_movimiento_caja(p jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_id    uuid;
  v_tipo  text;
  v_monto bigint;
  v_ses   kuadra.sesiones_caja%rowtype;
  v_ant   kuadra.movimientos_caja%rowtype;
  v_rol   kuadra.rol_miembro;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'La solicitud debe ser un objeto JSON' using errcode = '22023';
  end if;
  v_id := (p ->> 'id')::uuid;
  v_tipo := p ->> 'tipo';
  if v_id is null then
    raise exception 'Falta el id del movimiento' using errcode = '22023';
  end if;
  if v_tipo is null or v_tipo not in ('inyeccion', 'entrega_parcial') then
    raise exception 'tipo debe ser inyeccion o entrega_parcial' using errcode = '22023';
  end if;
  if coalesce(p ->> 'monto', '') !~ '^[0-9]{1,15}$' or (p ->> 'monto')::bigint <= 0 then
    raise exception 'El monto debe ser un entero mayor que cero' using errcode = '22023';
  end if;
  v_monto := (p ->> 'monto')::bigint;

  select * into v_ses from kuadra.sesiones_caja s where s.id = (p ->> 'sesion_caja_id')::uuid;
  v_rol := kuadra.rol_en(v_ses.org_id);
  if v_ses.id is null or v_rol is null or v_rol not in ('admin', 'supervisor', 'cobrador')
     or not kuadra.ruta_visible(v_ses.org_id, v_ses.ruta_id)
     or (v_rol = 'cobrador' and v_ses.cobrador_id <> v_uid) then
    raise exception 'Sesion de caja no encontrada o sin permiso' using errcode = '42501';
  end if;
  if v_rol = 'cobrador' and v_tipo <> 'entrega_parcial' then
    raise exception 'Solo un administrador o supervisor registra inyecciones: sin permiso' using errcode = '42501';
  end if;

  select * into v_ant from kuadra.movimientos_caja m where m.id = v_id;
  if v_ant.id is not null then
    if v_ant.sesion_caja_id = v_ses.id and v_ant.monto = v_monto and v_ant.tipo::text = v_tipo then
      return v_id;
    end if;
    raise exception 'Ya existe un movimiento con ese id y datos distintos' using errcode = '23505';
  end if;

  insert into kuadra.movimientos_caja (id, org_id, sesion_caja_id, ruta_id, tipo, monto, nota, autorizado_por,
                                       creado_por, client_created_at, dispositivo_id, lat, lng)
  values (v_id, v_ses.org_id, v_ses.id, v_ses.ruta_id, v_tipo::kuadra.tipo_mov_caja, v_monto,
          nullif(btrim(coalesce(p ->> 'nota', '')), ''),
          case when v_rol <> 'cobrador' then v_uid end, v_uid, (p ->> 'client_created_at')::timestamptz,
          p ->> 'dispositivo_id', (p ->> 'lat')::double precision, (p ->> 'lng')::double precision)
  on conflict (id) do nothing;
  return v_id;
end
$$;

-- Admin / supervisor confirma que recibio (o no) una entrega parcial del cobrador.
create or replace function kuadra.confirmar_entrega(p_movimiento_id uuid, p_recibida boolean, p_motivo text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_mov kuadra.movimientos_caja%rowtype;
  v_rol kuadra.rol_miembro;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p_recibida is null then
    raise exception 'Debe indicar si recibio el dinero' using errcode = '22023';
  end if;
  if not p_recibida and btrim(coalesce(p_motivo, '')) = '' then
    raise exception 'El motivo es obligatorio para no recibir una entrega' using errcode = '22023';
  end if;
  select * into v_mov from kuadra.movimientos_caja where id = p_movimiento_id for update;
  v_rol := kuadra.rol_en(v_mov.org_id);
  if v_mov.id is null or v_rol is null or v_rol not in ('admin', 'supervisor')
     or not kuadra.ruta_visible(v_mov.org_id, v_mov.ruta_id) then
    raise exception 'Entrega no encontrada o sin permiso' using errcode = '42501';
  end if;
  if v_mov.estado_confirmacion <> 'por_confirmar' then
    raise exception 'La entrega no esta pendiente de confirmacion' using errcode = '55000';
  end if;
  update kuadra.movimientos_caja
     set estado_confirmacion = case when p_recibida then 'confirmado' else 'rechazado' end,
         confirmado_por = v_uid, confirmado_en = now(),
         motivo_rechazo = case when p_recibida then null else btrim(p_motivo) end
   where id = v_mov.id;
  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_mov.org_id, v_uid, case when p_recibida then 'confirmar_entrega' else 'rechazar_entrega' end,
          'movimientos_caja', v_mov.id,
          jsonb_build_object('rol', v_rol, 'monto', v_mov.monto, 'motivo', btrim(p_motivo)));
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Precierre del cobrador (idempotente por p_id; el telefono lo encola sin senal)
-- ---------------------------------------------------------------------------
create or replace function kuadra.precerrar_caja(
  p_sesion_id uuid, p_efectivo_declarado bigint, p_id uuid, p_creado_en timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_ses   kuadra.sesiones_caja%rowtype;
  v_ciego boolean;
  v_t     jsonb;
  v_res   jsonb;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p_id is null or p_efectivo_declarado is null or p_efectivo_declarado < 0 then
    raise exception 'El efectivo declarado debe ser un entero >= 0' using errcode = '22023';
  end if;
  select * into v_ses from kuadra.sesiones_caja where id = p_sesion_id for update;
  if v_ses.id is null or kuadra.rol_en(v_ses.org_id) is null or v_ses.cobrador_id <> v_uid then
    raise exception 'Sesion de caja no encontrada o sin permiso' using errcode = '42501';
  end if;

  if v_ses.precierre_id is distinct from p_id then
    if v_ses.estado = 'cerrada' then
      raise exception 'La sesion de caja ya esta cerrada' using errcode = 'P0001';
    end if;
    if v_ses.estado = 'precerrada' then
      raise exception 'La caja ya está en precierre' using errcode = 'P0001';
    end if;
    update kuadra.sesiones_caja
       set estado = 'precerrada', efectivo_declarado = p_efectivo_declarado, precierre_id = p_id,
           precierre_en = clock_timestamp(), precierre_cliente_en = least(coalesce(p_creado_en, clock_timestamp()), clock_timestamp())
     where id = v_ses.id;
    insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
    values (v_ses.org_id, v_uid, 'precerrar_caja', 'sesiones_caja', v_ses.id,
            jsonb_build_object('efectivo_declarado', p_efectivo_declarado));
    select * into v_ses from kuadra.sesiones_caja where id = p_sesion_id;
  end if;

  v_res := jsonb_build_object('sesion_id', v_ses.id, 'estado', v_ses.estado,
                              'efectivo_declarado', v_ses.efectivo_declarado);
  select v_ses.arqueo_ciego or coalesce(o.config ->> 'arqueo_ciego', 'false') = 'true' into v_ciego
    from kuadra.organizaciones o where o.id = v_ses.org_id;
  -- Con arqueo ciego no se revela el esperado mientras la caja no este cerrada.
  if v_ses.estado = 'cerrada' then
    v_res := v_res || jsonb_build_object('esperado', v_ses.efectivo_esperado, 'diferencia', v_ses.diferencia);
  elsif not v_ciego then
    v_t := kuadra.terminos_caja(v_ses.id);
    v_res := v_res || jsonb_build_object('esperado', (v_t ->> 'esperado')::bigint);
  end if;
  return v_res;
end
$$;

-- ---------------------------------------------------------------------------
-- 8. Resumen de una caja y panel del dia
-- ---------------------------------------------------------------------------
create or replace function kuadra.resumen_caja(p_sesion_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_ses    kuadra.sesiones_caja%rowtype;
  v_rol    kuadra.rol_miembro;
  v_oculto boolean;
  v_t      jsonb;
  v_pend   record;
  v_res    jsonb;
begin
  select * into v_ses from kuadra.sesiones_caja where id = p_sesion_id;
  v_rol := kuadra.rol_en(v_ses.org_id);
  if v_uid is null or v_ses.id is null or v_rol is null or v_rol not in ('admin', 'supervisor', 'cobrador')
     or not kuadra.ruta_visible(v_ses.org_id, v_ses.ruta_id)
     or (v_rol = 'cobrador' and v_ses.cobrador_id <> v_uid) then
    raise exception 'Sesion de caja no encontrada o sin permiso' using errcode = '42501';
  end if;
  v_oculto := v_rol = 'cobrador' and v_ses.estado <> 'cerrada' and (
    v_ses.arqueo_ciego or exists (select 1 from kuadra.organizaciones o
                                   where o.id = v_ses.org_id and o.config ->> 'arqueo_ciego' = 'true'));

  v_res := jsonb_build_object(
    'sesion', jsonb_build_object(
      'id', v_ses.id, 'ruta_id', v_ses.ruta_id, 'fecha', v_ses.fecha, 'estado', v_ses.estado,
      'cobrador_id', v_ses.cobrador_id, 'precierre_en', v_ses.precierre_en,
      'ruta_nombre', (select r.nombre from kuadra.rutas r where r.id = v_ses.ruta_id),
      'cobrador_nombre', (select p.nombre from kuadra.perfiles p where p.id = v_ses.cobrador_id)),
    'oculto', v_oculto,
    'declarado', v_ses.efectivo_declarado,
    'terminos', null, 'esperado', null, 'contado', null, 'diferencia', null,
    'tratamiento', null, 'nota_cierre', null);
  if v_oculto then
    return v_res;
  end if;

  if v_ses.estado = 'cerrada' then
    v_t := coalesce(v_ses.cierre_terminos, kuadra.terminos_caja(v_ses.id));
    v_res := v_res || jsonb_build_object(
      'esperado', v_ses.efectivo_esperado, 'contado', v_ses.efectivo_contado, 'diferencia', v_ses.diferencia,
      'tratamiento', v_ses.tratamiento_diferencia, 'nota_cierre', v_ses.nota_cierre);
  else
    v_t := kuadra.terminos_caja(v_ses.id);
    v_res := v_res || jsonb_build_object('esperado', (v_t ->> 'esperado')::bigint);
  end if;
  select * into v_pend from kuadra.pendientes_caja(v_ses.id);
  return v_res || jsonb_build_object(
    'terminos', v_t - 'esperado',
    'pendientes', jsonb_build_object('gastos', v_pend.gastos, 'entregas', v_pend.entregas),
    'informativos', jsonb_build_object('digitales_por_verificar', v_pend.digitales,
                                       'digitales_monto', v_pend.digitales_monto),
    'gastos', (select coalesce(jsonb_agg(jsonb_build_object(
                  'id', g.id, 'categoria', g.categoria, 'monto', g.monto, 'nota', g.nota,
                  'foto_path', g.foto_recibo_path,
                  'estado', case when g.rechazado then 'rechazado'
                                 when g.requiere_aprobacion and g.aprobado_en is null then 'pendiente'
                                 else 'aprobado' end)
                order by g.client_created_at, g.id), '[]'::jsonb)
                 from kuadra.gastos g where g.org_id = v_ses.org_id and g.sesion_caja_id = v_ses.id),
    'movimientos', (select coalesce(jsonb_agg(jsonb_build_object(
                  'id', m.id, 'tipo', m.tipo, 'monto', m.monto, 'nota', m.nota,
                  'estado', m.estado_confirmacion, 'creado_en', m.creada_en)
                order by m.creada_en, m.id), '[]'::jsonb)
                 from kuadra.movimientos_caja m where m.org_id = v_ses.org_id and m.sesion_caja_id = v_ses.id));
end
$$;

create or replace function kuadra.panel_cajas(p_org_id uuid, p_fecha date default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_rol   kuadra.rol_miembro := kuadra.rol_en(p_org_id);
  v_fecha date;
begin
  if v_rol is null or v_rol not in ('admin', 'supervisor') then
    raise exception 'Sin permiso para ver el panel de cajas' using errcode = '42501';
  end if;
  v_fecha := coalesce(p_fecha, kuadra.hoy_de(p_org_id));
  return jsonb_build_object(
    'fecha', v_fecha,
    'rutas', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'ruta_id', r.id, 'ruta_nombre', r.nombre,
          'cobrador', case when pf.id is null then null
                           else jsonb_build_object('id', pf.id, 'nombre', pf.nombre) end,
          'sesion_id', s.id, 'estado', s.estado, 'base_inicial', s.base_inicial,
          'esperado', case when s.id is null then null
                           when s.estado = 'cerrada' then s.efectivo_esperado
                           else (kuadra.terminos_caja(s.id) ->> 'esperado')::bigint end,
          'declarado', s.efectivo_declarado, 'contado', s.efectivo_contado,
          'diferencia', case when s.estado = 'cerrada' then s.diferencia
                             when s.efectivo_declarado is not null
                               then s.efectivo_declarado - (kuadra.terminos_caja(s.id) ->> 'esperado')::bigint end,
          'gastos_pendientes', coalesce(pe.gastos, 0), 'entregas_pendientes', coalesce(pe.entregas, 0),
          'digitales_por_verificar', coalesce(pe.digitales, 0),
          'anteriores_abiertas', (
             select coalesce(jsonb_agg(jsonb_build_object('sesion_id', a.id, 'fecha', a.fecha, 'estado', a.estado)
                                       order by a.fecha), '[]'::jsonb)
               from kuadra.sesiones_caja a
              where a.org_id = p_org_id and a.ruta_id = r.id and a.fecha < v_fecha and a.estado <> 'cerrada'))
        order by r.nombre, r.id), '[]'::jsonb)
        from kuadra.rutas r
        left join kuadra.sesiones_caja s on s.ruta_id = r.id and s.fecha = v_fecha
        left join kuadra.perfiles pf on pf.id = coalesce(s.cobrador_id, r.cobrador_id)
        left join lateral kuadra.pendientes_caja(s.id) pe on s.id is not null
       where r.org_id = p_org_id and (r.activa or s.id is not null) and kuadra.ruta_visible(p_org_id, r.id)));
end
$$;

-- ---------------------------------------------------------------------------
-- 9. Cierre (admin / supervisor): efectivo contado por quien recibe
-- ---------------------------------------------------------------------------
create or replace function kuadra.cerrar_caja_interno(
  p_sesion_id uuid, p_contado bigint, p_tratamiento text, p_nota text, p_firma_antigua boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_ses   kuadra.sesiones_caja%rowtype;
  v_rol   kuadra.rol_miembro;
  v_pend  record;
  v_t     jsonb;
  v_esp   bigint;
  v_dif   bigint;
  v_trat  text := nullif(btrim(coalesce(p_tratamiento, '')), '');
  v_nota  text := nullif(btrim(coalesce(p_nota, '')), '');
  v_cargo uuid;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p_contado is null or p_contado < 0 then
    raise exception 'El efectivo contado debe ser un entero >= 0' using errcode = '22023';
  end if;
  select * into v_ses from kuadra.sesiones_caja where id = p_sesion_id for update;
  v_rol := kuadra.rol_en(v_ses.org_id);
  if v_ses.id is null or v_rol is null or v_rol not in ('admin', 'supervisor')
     or not kuadra.ruta_visible(v_ses.org_id, v_ses.ruta_id) then
    raise exception 'Sesion de caja no encontrada o sin permiso' using errcode = '42501';
  end if;
  if v_ses.estado = 'cerrada' then
    raise exception 'La sesion de caja ya esta cerrada' using errcode = '55000';
  end if;
  select * into v_pend from kuadra.pendientes_caja(v_ses.id);
  if v_pend.gastos > 0 then
    raise exception 'Hay % gasto(s) pendiente(s) de aprobacion: resuelvalos antes de cerrar', v_pend.gastos
      using errcode = '55000';
  end if;
  if v_pend.entregas > 0 then
    raise exception 'Hay % entrega(s) pendiente(s) de confirmacion: resuelvalas antes de cerrar', v_pend.entregas
      using errcode = '55000';
  end if;

  v_t := kuadra.terminos_caja(v_ses.id);
  v_esp := (v_t ->> 'esperado')::bigint;
  v_dif := p_contado - v_esp;

  if v_dif < 0 then
    if p_firma_antigua then
      v_trat := 'descuento_cobrador';
    end if;
    if v_trat is null or v_trat not in ('descuento_cobrador', 'novedad_justificada') then
      raise exception 'Hay un faltante: elige el tratamiento (descuento_cobrador o novedad_justificada)'
        using errcode = '22023';
    end if;
    if v_trat = 'novedad_justificada' and v_nota is null then
      raise exception 'La novedad justificada exige una nota' using errcode = '22023';
    end if;
  elsif v_dif > 0 then
    if v_nota is null and p_firma_antigua then
      v_nota := 'Sobrante registrado sin nota';
    end if;
    if v_nota is null then
      raise exception 'Hay un sobrante: escribe una nota' using errcode = '22023';
    end if;
    v_trat := 'sobrante';
  else
    v_trat := null;
  end if;

  update kuadra.sesiones_caja
     set efectivo_contado = p_contado, efectivo_esperado = v_esp, diferencia = v_dif,
         estado = 'cerrada', cerrada_por = v_uid, cerrada_en = now(),
         tratamiento_diferencia = v_trat, nota_cierre = v_nota, cierre_terminos = v_t - 'esperado'
   where id = v_ses.id;

  if v_dif < 0 and v_trat = 'descuento_cobrador' then
    insert into kuadra.cuenta_cobrador (org_id, cobrador_id, tipo, origen, monto, sesion_caja_id, motivo, creado_por)
    values (v_ses.org_id, v_ses.cobrador_id, 'cargo', 'faltante_arqueo', -v_dif, v_ses.id,
            coalesce(v_nota, 'Faltante en el arqueo del ' || to_char(v_ses.fecha, 'DD/MM/YYYY')), v_uid)
    returning id into v_cargo;
  end if;

  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_ses.org_id, v_uid, 'cerrar_sesion_caja', 'sesiones_caja', v_ses.id,
          jsonb_build_object('efectivo_contado', p_contado, 'efectivo_esperado', v_esp, 'diferencia', v_dif,
                             'tratamiento', v_trat, 'nota', v_nota, 'rol', v_rol));
  return jsonb_build_object('sesion_id', v_ses.id, 'esperado', v_esp, 'contado', p_contado, 'diferencia', v_dif,
                            'tratamiento', v_trat, 'cargo_id', v_cargo);
end
$$;

create or replace function kuadra.cerrar_caja(
  p_sesion_id uuid, p_efectivo_contado bigint, p_tratamiento text default null, p_nota text default null)
returns jsonb
language sql security definer set search_path = ''
as $$ select kuadra.cerrar_caja_interno(p_sesion_id, p_efectivo_contado, p_tratamiento, p_nota, false) $$;

-- Firma de la etapa 1 (compatibilidad): un faltante queda como descuento al cobrador, que un
-- administrador puede condonar con motivo.
create or replace function kuadra.cerrar_sesion_caja(p_sesion_id uuid, p_efectivo_contado bigint)
returns table (o_esperado bigint, o_diferencia bigint)
language sql security definer set search_path = ''
as $$
  select (r ->> 'esperado')::bigint, (r ->> 'diferencia')::bigint
    from (select kuadra.cerrar_caja_interno(p_sesion_id, p_efectivo_contado, null, null, true) as r) x
$$;

-- ---------------------------------------------------------------------------
-- 10. Cuenta del cobrador: abonos, condonaciones y consulta
--     p = { id, org_id, cobrador_id, origen: 'abono_cobrador'|'condonacion'|'cargo_manual', monto, motivo }
-- ---------------------------------------------------------------------------
create or replace function kuadra.registrar_abono_cobrador(p jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_id     uuid;
  v_org    uuid;
  v_cob    uuid;
  v_origen text;
  v_monto  bigint;
  v_motivo text;
  v_saldo  bigint;
  v_ant    kuadra.cuenta_cobrador%rowtype;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'La solicitud debe ser un objeto JSON' using errcode = '22023';
  end if;
  v_id := (p ->> 'id')::uuid;
  v_org := (p ->> 'org_id')::uuid;
  v_cob := (p ->> 'cobrador_id')::uuid;
  v_origen := p ->> 'origen';
  v_motivo := nullif(btrim(coalesce(p ->> 'motivo', '')), '');
  if v_org is null or kuadra.rol_en(v_org) is distinct from 'admin' then
    raise exception 'Solo un administrador registra abonos o condonaciones: sin permiso' using errcode = '42501';
  end if;
  if v_id is null or v_cob is null then
    raise exception 'Faltan campos obligatorios (id, cobrador_id)' using errcode = '22023';
  end if;
  if v_origen is null or v_origen not in ('abono_cobrador', 'condonacion', 'cargo_manual') then
    raise exception 'origen debe ser abono_cobrador, condonacion o cargo_manual' using errcode = '22023';
  end if;
  if v_motivo is null then
    raise exception 'El motivo es obligatorio' using errcode = '22023';
  end if;
  if coalesce(p ->> 'monto', '') !~ '^[0-9]{1,15}$' or (p ->> 'monto')::bigint <= 0 then
    raise exception 'El monto debe ser un entero mayor que cero' using errcode = '22023';
  end if;
  v_monto := (p ->> 'monto')::bigint;
  if not exists (select 1 from kuadra.membresias m where m.org_id = v_org and m.perfil_id = v_cob) then
    raise exception 'El cobrador no pertenece a la organizacion: sin permiso' using errcode = '42501';
  end if;
  -- Serializa por cobrador: dos abonos a la vez no pueden superar la deuda.
  perform pg_advisory_xact_lock(hashtextextended('kuadra.cuenta:' || v_org::text || v_cob::text, 0));

  select * into v_ant from kuadra.cuenta_cobrador c where c.id = v_id;
  if v_ant.id is not null then
    if v_ant.org_id = v_org and v_ant.cobrador_id = v_cob and v_ant.monto = v_monto and v_ant.origen = v_origen then
      return v_id;
    end if;
    raise exception 'Ya existe un movimiento con ese id y datos distintos' using errcode = '23505';
  end if;
  select coalesce(sum(case when c.tipo = 'cargo' then c.monto else -c.monto end), 0) into v_saldo
    from kuadra.cuenta_cobrador c where c.org_id = v_org and c.cobrador_id = v_cob;
  if v_origen <> 'cargo_manual' and v_monto > v_saldo then
    raise exception 'El monto supera lo que debe el cobrador (%)', greatest(v_saldo, 0) using errcode = '22023';
  end if;
  insert into kuadra.cuenta_cobrador (id, org_id, cobrador_id, tipo, origen, monto, motivo, creado_por)
  values (v_id, v_org, v_cob, case when v_origen = 'cargo_manual' then 'cargo' else 'abono' end,
          v_origen, v_monto, v_motivo, v_uid);
  return v_id;
end
$$;

-- Cuentas visibles: [{ cobrador_id, nombre, saldo, movimientos: [...] }].
create or replace function kuadra.cuentas_cobradores(p_org_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if kuadra.rol_en(p_org_id) is null then
    raise exception 'Sin permiso para ver las cuentas' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(x.cuenta order by x.nombre, x.cobrador_id), '[]'::jsonb)
      from (
        select p.nombre, c.cobrador_id, jsonb_build_object(
                 'cobrador_id', c.cobrador_id, 'nombre', p.nombre,
                 'saldo', sum(case when c.tipo = 'cargo' then c.monto else -c.monto end),
                 'movimientos', jsonb_agg(jsonb_build_object(
                    'id', c.id, 'tipo', c.tipo, 'origen', c.origen, 'monto', c.monto, 'motivo', c.motivo,
                    'creado_en', c.creado_en, 'sesion_caja_id', c.sesion_caja_id, 'pago_id', c.pago_id)
                    order by c.creado_en desc, c.id)) as cuenta
          from kuadra.cuenta_cobrador c
          join kuadra.perfiles p on p.id = c.cobrador_id
         where c.org_id = p_org_id and kuadra.cuenta_visible(p_org_id, c.cobrador_id)
         group by c.cobrador_id, p.nombre) x);
end
$$;

-- ---------------------------------------------------------------------------
-- 11. Bandeja (etapa 4): igual a la migracion 700; solo cambia el texto de la alerta caja_cerrada.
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
-- 12. descargar_ruta: igual a la migracion 700 mas la caja del dia (movimientos, gastos, tope).
-- ---------------------------------------------------------------------------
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
    'rechazos', v_nov -> 'rechazos');
end
$$;

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
revoke all on function
  kuadra.movimientos_transiciones(), kuadra.movimientos_confirmacion(), kuadra.reintegro_interno(uuid),
  kuadra.terminos_caja(uuid), kuadra.pendientes_caja(uuid), kuadra.hoy_de(uuid),
  kuadra.cerrar_caja_interno(uuid, bigint, text, text, boolean), kuadra.gastos_requiere_aprobacion(),
  kuadra.bloquear_sesion_cerrada(), kuadra.sesiones_transiciones()
  from public, anon, authenticated;
revoke all on function
  kuadra.tope_gasto_de(uuid, uuid, uuid), kuadra.cuenta_visible(uuid, uuid),
  kuadra.abrir_caja(uuid, bigint, date), kuadra.abrir_cajas_del_dia(uuid, jsonb, date),
  kuadra.registrar_movimiento_caja(jsonb), kuadra.confirmar_entrega(uuid, boolean, text),
  kuadra.precerrar_caja(uuid, bigint, uuid, timestamptz), kuadra.resumen_caja(uuid),
  kuadra.panel_cajas(uuid, date), kuadra.cerrar_caja(uuid, bigint, text, text),
  kuadra.cerrar_sesion_caja(uuid, bigint), kuadra.registrar_abono_cobrador(jsonb),
  kuadra.cuentas_cobradores(uuid), kuadra.bandeja_verificacion(uuid, int, timestamptz),
  kuadra.descargar_ruta(uuid), kuadra.proponer_reintegro(uuid),
  kuadra.verificar_pago(uuid, boolean, text, bigint, text)
  from public, anon;
grant execute on function
  kuadra.cuenta_visible(uuid, uuid),
  kuadra.abrir_caja(uuid, bigint, date), kuadra.abrir_cajas_del_dia(uuid, jsonb, date),
  kuadra.registrar_movimiento_caja(jsonb), kuadra.confirmar_entrega(uuid, boolean, text),
  kuadra.precerrar_caja(uuid, bigint, uuid, timestamptz), kuadra.resumen_caja(uuid),
  kuadra.panel_cajas(uuid, date), kuadra.cerrar_caja(uuid, bigint, text, text),
  kuadra.cerrar_sesion_caja(uuid, bigint), kuadra.registrar_abono_cobrador(jsonb),
  kuadra.cuentas_cobradores(uuid), kuadra.bandeja_verificacion(uuid, int, timestamptz),
  kuadra.descargar_ruta(uuid), kuadra.proponer_reintegro(uuid),
  kuadra.verificar_pago(uuid, boolean, text, bigint, text)
  to authenticated, service_role;
-- descargar_ruta es SECURITY INVOKER: quien la llama necesita ejecutar tope_gasto_de.
grant execute on function kuadra.tope_gasto_de(uuid, uuid, uuid) to authenticated, service_role;
