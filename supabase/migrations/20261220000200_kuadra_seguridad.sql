-- Kuadra de PascalIA - Etapa 1 / migracion 2: seguridad (helpers, RLS, grants, funciones de negocio).
-- Solo se lee auth.uid(). Nada fuera del schema kuadra. Idempotente.

-- ---------------------------------------------------------------------------
-- Funciones helper (SECURITY DEFINER, STABLE, search_path vacio)
-- ---------------------------------------------------------------------------
create or replace function kuadra.es_plataforma_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from kuadra.plataforma_admins pa where pa.user_id = auth.uid())
$$;

-- Rol del usuario actual en la organizacion; null si no es miembro activo
-- (o si la organizacion esta suspendida).
create or replace function kuadra.rol_en(p_org uuid)
returns kuadra.rol_miembro
language sql stable security definer set search_path = ''
as $$
  select m.rol
  from kuadra.membresias m
  join kuadra.organizaciones o on o.id = m.org_id
  where m.org_id = p_org and m.perfil_id = auth.uid() and m.activo and o.activa
$$;

create or replace function kuadra.tiene_rol(p_org uuid, p_roles kuadra.rol_miembro[])
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(kuadra.rol_en(p_org) = any (p_roles), false)
$$;

-- admin: todas las rutas; supervisor: las de ruta_supervisores; cobrador: solo la suya.
create or replace function kuadra.ruta_visible(p_org uuid, p_ruta uuid)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_rol kuadra.rol_miembro;
begin
  v_rol := kuadra.rol_en(p_org);
  if v_rol is null or p_ruta is null then
    return false;
  end if;
  if v_rol = 'admin' then
    return true;
  elsif v_rol = 'supervisor' then
    return exists (select 1 from kuadra.ruta_supervisores rs
                   where rs.org_id = p_org and rs.ruta_id = p_ruta and rs.perfil_id = auth.uid());
  elsif v_rol = 'cobrador' then
    return exists (select 1 from kuadra.rutas r
                   where r.org_id = p_org and r.id = p_ruta and r.cobrador_id = auth.uid());
  end if;
  return false;
end
$$;

-- Concesion de soporte vigente para el SuperAdmin actual (solo lectura).
create or replace function kuadra.soporte_activo(p_org uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from kuadra.concesiones_soporte c
    join kuadra.plataforma_admins pa on pa.user_id = c.admin_id
    where c.org_id = p_org and c.admin_id = auth.uid() and c.hasta > now())
$$;

-- Una sesion de caja acepta nuevos registros (pagos, gastos, movimientos) cuando esta
-- abierta; en precierre solo los acepta admin/supervisor.
create or replace function kuadra.sesion_acepta_registro(p_org uuid, p_sesion uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select s.estado = 'abierta'
            or (s.estado = 'precerrada' and kuadra.rol_en(p_org) in ('admin', 'supervisor'))
     from kuadra.sesiones_caja s
     where s.org_id = p_org and s.id = p_sesion),
    false)
$$;

-- ---------------------------------------------------------------------------
-- RLS habilitada y FORCE en todas las tablas
-- ---------------------------------------------------------------------------
-- Con FORCE, hasta el propietario queda sujeto a las politicas, y las funciones
-- SECURITY DEFINER corren como propietario. Por eso se crea una politica explicita para
-- el rol que ejecuta esta migracion (el propietario). Los roles de la API (anon,
-- authenticated) nunca son el propietario.
do $$
declare
  t text;
begin
  foreach t in array array[
    'organizaciones', 'perfiles', 'membresias', 'plataforma_admins', 'concesiones_soporte',
    'rutas', 'ruta_supervisores', 'clientes', 'referencias_cliente', 'novedades_cliente',
    'plantillas_credito', 'creditos', 'cuotas', 'sesiones_caja', 'pagos', 'asignaciones_pago',
    'gastos', 'movimientos_caja', 'auditoria']
  loop
    execute format('alter table kuadra.%I enable row level security', t);
    execute format('alter table kuadra.%I force row level security', t);
    execute format('drop policy if exists dueno_migraciones on kuadra.%I', t);
    execute format(
      'create policy dueno_migraciones on kuadra.%I as permissive for all to %I using (true) with check (true)',
      t, current_user);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Politicas
-- ---------------------------------------------------------------------------
-- organizaciones
drop policy if exists organizaciones_sel on kuadra.organizaciones;
create policy organizaciones_sel on kuadra.organizaciones for select to authenticated
  using (kuadra.rol_en(id) is not null or kuadra.es_plataforma_admin() or kuadra.soporte_activo(id));
drop policy if exists organizaciones_upd on kuadra.organizaciones;
create policy organizaciones_upd on kuadra.organizaciones for update to authenticated
  using (kuadra.rol_en(id) = 'admin') with check (kuadra.rol_en(id) = 'admin');

-- perfiles: el propio, o miembros de organizaciones que yo puedo ver (via RLS de membresias)
drop policy if exists perfiles_sel on kuadra.perfiles;
create policy perfiles_sel on kuadra.perfiles for select to authenticated
  using (id = auth.uid()
         or exists (select 1 from kuadra.membresias m where m.perfil_id = perfiles.id));
drop policy if exists perfiles_upd on kuadra.perfiles;
create policy perfiles_upd on kuadra.perfiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- membresias
drop policy if exists membresias_sel on kuadra.membresias;
create policy membresias_sel on kuadra.membresias for select to authenticated
  using (perfil_id = auth.uid()
         or kuadra.tiene_rol(org_id, array['admin', 'supervisor']::kuadra.rol_miembro[])
         or kuadra.soporte_activo(org_id));
drop policy if exists membresias_ins on kuadra.membresias;
create policy membresias_ins on kuadra.membresias for insert to authenticated
  with check (kuadra.rol_en(org_id) = 'admin');
drop policy if exists membresias_upd on kuadra.membresias;
create policy membresias_upd on kuadra.membresias for update to authenticated
  using (kuadra.rol_en(org_id) = 'admin') with check (kuadra.rol_en(org_id) = 'admin');

-- plataforma_admins: sin politicas para authenticated (solo service_role y funciones definer)

-- concesiones_soporte: las otorga el admin de la organizacion (max. 30 dias) y las ve el
-- admin de la organizacion y el SuperAdmin beneficiario.
drop policy if exists concesiones_sel on kuadra.concesiones_soporte;
create policy concesiones_sel on kuadra.concesiones_soporte for select to authenticated
  using (kuadra.rol_en(org_id) = 'admin' or admin_id = auth.uid());
drop policy if exists concesiones_ins on kuadra.concesiones_soporte;
create policy concesiones_ins on kuadra.concesiones_soporte for insert to authenticated
  with check (kuadra.rol_en(org_id) = 'admin'
              and creada_por = auth.uid()
              and hasta > now() and hasta <= now() + interval '30 days');

-- rutas
drop policy if exists rutas_sel on kuadra.rutas;
create policy rutas_sel on kuadra.rutas for select to authenticated
  using (kuadra.ruta_visible(org_id, id)
         or kuadra.rol_en(org_id) = 'bodeguero'
         or kuadra.soporte_activo(org_id));
drop policy if exists rutas_ins on kuadra.rutas;
create policy rutas_ins on kuadra.rutas for insert to authenticated
  with check (kuadra.rol_en(org_id) = 'admin');
drop policy if exists rutas_upd on kuadra.rutas;
create policy rutas_upd on kuadra.rutas for update to authenticated
  using (kuadra.rol_en(org_id) = 'admin') with check (kuadra.rol_en(org_id) = 'admin');

-- ruta_supervisores
drop policy if exists ruta_sup_sel on kuadra.ruta_supervisores;
create policy ruta_sup_sel on kuadra.ruta_supervisores for select to authenticated
  using (perfil_id = auth.uid() or kuadra.rol_en(org_id) = 'admin' or kuadra.soporte_activo(org_id));
drop policy if exists ruta_sup_ins on kuadra.ruta_supervisores;
create policy ruta_sup_ins on kuadra.ruta_supervisores for insert to authenticated
  with check (kuadra.rol_en(org_id) = 'admin'
              and exists (select 1 from kuadra.membresias m
                          where m.org_id = ruta_supervisores.org_id
                            and m.perfil_id = ruta_supervisores.perfil_id
                            and m.rol = 'supervisor' and m.activo));
drop policy if exists ruta_sup_del on kuadra.ruta_supervisores;
create policy ruta_sup_del on kuadra.ruta_supervisores for delete to authenticated
  using (kuadra.rol_en(org_id) = 'admin');

-- clientes
drop policy if exists clientes_sel on kuadra.clientes;
create policy clientes_sel on kuadra.clientes for select to authenticated
  using (kuadra.ruta_visible(org_id, ruta_id) or kuadra.soporte_activo(org_id));
drop policy if exists clientes_ins on kuadra.clientes;
create policy clientes_ins on kuadra.clientes for insert to authenticated
  with check (
    kuadra.tiene_rol(org_id, array['admin', 'supervisor', 'cobrador']::kuadra.rol_miembro[])
    and kuadra.ruta_visible(org_id, ruta_id)
    and creado_por = auth.uid()
    -- un cobrador no fija cupo, bloqueo ni calificacion: eso lo decide admin/supervisor
    and (kuadra.rol_en(org_id) <> 'cobrador' or (cupo = 0 and not bloqueado and calificacion = 'B')));
drop policy if exists clientes_upd on kuadra.clientes;
create policy clientes_upd on kuadra.clientes for update to authenticated
  using (kuadra.tiene_rol(org_id, array['admin', 'supervisor']::kuadra.rol_miembro[])
         and kuadra.ruta_visible(org_id, ruta_id))
  with check (kuadra.tiene_rol(org_id, array['admin', 'supervisor']::kuadra.rol_miembro[])
              and kuadra.ruta_visible(org_id, ruta_id));

-- referencias_cliente (visibilidad heredada de clientes via su propia RLS)
drop policy if exists referencias_sel on kuadra.referencias_cliente;
create policy referencias_sel on kuadra.referencias_cliente for select to authenticated
  using (exists (select 1 from kuadra.clientes c
                 where c.org_id = referencias_cliente.org_id and c.id = referencias_cliente.cliente_id));
drop policy if exists referencias_ins on kuadra.referencias_cliente;
create policy referencias_ins on kuadra.referencias_cliente for insert to authenticated
  with check (kuadra.tiene_rol(org_id, array['admin', 'supervisor', 'cobrador']::kuadra.rol_miembro[])
              and exists (select 1 from kuadra.clientes c
                          where c.org_id = referencias_cliente.org_id and c.id = referencias_cliente.cliente_id));
drop policy if exists referencias_upd on kuadra.referencias_cliente;
create policy referencias_upd on kuadra.referencias_cliente for update to authenticated
  using (kuadra.tiene_rol(org_id, array['admin', 'supervisor']::kuadra.rol_miembro[])
         and exists (select 1 from kuadra.clientes c
                     where c.org_id = referencias_cliente.org_id and c.id = referencias_cliente.cliente_id))
  with check (kuadra.tiene_rol(org_id, array['admin', 'supervisor']::kuadra.rol_miembro[]));
drop policy if exists referencias_del on kuadra.referencias_cliente;
create policy referencias_del on kuadra.referencias_cliente for delete to authenticated
  using (kuadra.rol_en(org_id) = 'admin');

-- novedades_cliente
drop policy if exists novedades_sel on kuadra.novedades_cliente;
create policy novedades_sel on kuadra.novedades_cliente for select to authenticated
  using (kuadra.ruta_visible(org_id, ruta_id) or kuadra.soporte_activo(org_id));
drop policy if exists novedades_ins on kuadra.novedades_cliente;
create policy novedades_ins on kuadra.novedades_cliente for insert to authenticated
  with check (
    kuadra.tiene_rol(org_id, array['admin', 'supervisor', 'cobrador']::kuadra.rol_miembro[])
    and kuadra.ruta_visible(org_id, ruta_id)
    and cobrador_id = auth.uid()
    and exists (select 1 from kuadra.clientes c
                where c.org_id = novedades_cliente.org_id
                  and c.id = novedades_cliente.cliente_id
                  and c.ruta_id = novedades_cliente.ruta_id));

-- plantillas_credito
drop policy if exists plantillas_sel on kuadra.plantillas_credito;
create policy plantillas_sel on kuadra.plantillas_credito for select to authenticated
  using (kuadra.tiene_rol(org_id, array['admin', 'supervisor', 'cobrador']::kuadra.rol_miembro[])
         or kuadra.soporte_activo(org_id));
drop policy if exists plantillas_ins on kuadra.plantillas_credito;
create policy plantillas_ins on kuadra.plantillas_credito for insert to authenticated
  with check (kuadra.rol_en(org_id) = 'admin');
drop policy if exists plantillas_upd on kuadra.plantillas_credito;
create policy plantillas_upd on kuadra.plantillas_credito for update to authenticated
  using (kuadra.rol_en(org_id) = 'admin') with check (kuadra.rol_en(org_id) = 'admin');

-- creditos / cuotas / asignaciones_pago: solo lectura para authenticated.
-- Las altas y cambios de estado se hacen con funciones del servidor (etapa 2).
drop policy if exists creditos_sel on kuadra.creditos;
create policy creditos_sel on kuadra.creditos for select to authenticated
  using (kuadra.ruta_visible(org_id, ruta_id) or kuadra.soporte_activo(org_id));

drop policy if exists cuotas_sel on kuadra.cuotas;
create policy cuotas_sel on kuadra.cuotas for select to authenticated
  using (exists (select 1 from kuadra.creditos c
                 where c.org_id = cuotas.org_id and c.id = cuotas.credito_id));

drop policy if exists asignaciones_sel on kuadra.asignaciones_pago;
create policy asignaciones_sel on kuadra.asignaciones_pago for select to authenticated
  using (exists (select 1 from kuadra.pagos p
                 where p.org_id = asignaciones_pago.org_id and p.id = asignaciones_pago.pago_id));

-- sesiones_caja
drop policy if exists sesiones_sel on kuadra.sesiones_caja;
create policy sesiones_sel on kuadra.sesiones_caja for select to authenticated
  using (kuadra.ruta_visible(org_id, ruta_id) or kuadra.soporte_activo(org_id));
drop policy if exists sesiones_ins on kuadra.sesiones_caja;
create policy sesiones_ins on kuadra.sesiones_caja for insert to authenticated
  with check (
    kuadra.tiene_rol(org_id, array['admin', 'supervisor']::kuadra.rol_miembro[])
    and kuadra.ruta_visible(org_id, ruta_id)
    and estado = 'abierta'
    and efectivo_contado is null and efectivo_esperado is null and diferencia is null
    and cerrada_por is null and cerrada_en is null);

-- pagos
drop policy if exists pagos_sel on kuadra.pagos;
create policy pagos_sel on kuadra.pagos for select to authenticated
  using (kuadra.ruta_visible(org_id, ruta_id) or kuadra.soporte_activo(org_id));
drop policy if exists pagos_ins on kuadra.pagos;
create policy pagos_ins on kuadra.pagos for insert to authenticated
  with check (
    kuadra.tiene_rol(org_id, array['admin', 'supervisor', 'cobrador']::kuadra.rol_miembro[])
    and kuadra.ruta_visible(org_id, ruta_id)
    and (kuadra.rol_en(org_id) <> 'cobrador' or (cobrador_id = auth.uid() and origen = 'campo'))
    -- el estado de verificacion solo lo cambian las funciones del servidor
    and estado_verificacion in ('no_aplica', 'por_verificar')
    and verificado_por is null and verificado_en is null and motivo_rechazo is null
    and anulado_en is null and anulado_por is null and motivo_anulacion is null
    -- el credito debe pertenecer a la misma ruta del pago
    and exists (select 1 from kuadra.creditos cr
                where cr.org_id = pagos.org_id and cr.id = pagos.credito_id and cr.ruta_id = pagos.ruta_id)
    and (sesion_caja_id is null or kuadra.sesion_acepta_registro(org_id, sesion_caja_id)));

-- asignaciones_pago: sin INSERT para authenticated (las crea el servidor, etapa 2).

-- gastos
drop policy if exists gastos_sel on kuadra.gastos;
create policy gastos_sel on kuadra.gastos for select to authenticated
  using (kuadra.ruta_visible(org_id, ruta_id) or kuadra.soporte_activo(org_id));
drop policy if exists gastos_ins on kuadra.gastos;
create policy gastos_ins on kuadra.gastos for insert to authenticated
  with check (
    kuadra.tiene_rol(org_id, array['admin', 'supervisor', 'cobrador']::kuadra.rol_miembro[])
    and kuadra.ruta_visible(org_id, ruta_id)
    and (kuadra.rol_en(org_id) <> 'cobrador' or cobrador_id = auth.uid())
    and aprobado_por is null and aprobado_en is null and not rechazado
    and kuadra.sesion_acepta_registro(org_id, sesion_caja_id));

-- movimientos_caja
drop policy if exists movimientos_sel on kuadra.movimientos_caja;
create policy movimientos_sel on kuadra.movimientos_caja for select to authenticated
  using (kuadra.ruta_visible(org_id, ruta_id) or kuadra.soporte_activo(org_id));
drop policy if exists movimientos_ins on kuadra.movimientos_caja;
create policy movimientos_ins on kuadra.movimientos_caja for insert to authenticated
  with check (
    kuadra.ruta_visible(org_id, ruta_id)
    and creado_por = auth.uid()
    and kuadra.sesion_acepta_registro(org_id, sesion_caja_id)
    and (
      (kuadra.rol_en(org_id) = 'cobrador' and tipo = 'entrega_parcial')
      or (kuadra.rol_en(org_id) in ('admin', 'supervisor')
          and tipo in ('inyeccion', 'entrega_parcial', 'desembolso_credito'))));

-- auditoria: solo lectura para el admin de la organizacion (y soporte con concesion)
drop policy if exists auditoria_sel on kuadra.auditoria;
create policy auditoria_sel on kuadra.auditoria for select to authenticated
  using (kuadra.rol_en(org_id) = 'admin' or kuadra.soporte_activo(org_id));

-- ---------------------------------------------------------------------------
-- Funciones de negocio (SECURITY DEFINER, validan rol y organizacion, auditan)
-- ---------------------------------------------------------------------------

-- Anula un pago y revierte sus asignaciones.
-- cobrador: solo si es suyo, la sesion esta abierta y (hora del servidor - synced_at) esta
-- dentro de organizaciones.config->>'ventana_anulacion_min' (default 10 min).
-- admin: siempre que la sesion no este cerrada. Supervisor: no anula (pide al admin).
create or replace function kuadra.anular_pago(p_pago_id uuid, p_motivo text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_pago    kuadra.pagos%rowtype;
  v_rol     kuadra.rol_miembro;
  v_estado  kuadra.estado_sesion_caja;
  v_config  jsonb;
  v_ventana integer;
  v_n       integer;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p_motivo is null or btrim(p_motivo) = '' then
    raise exception 'El motivo de anulacion es obligatorio' using errcode = '22023';
  end if;

  select * into v_pago from kuadra.pagos where id = p_pago_id for update;
  if not found then
    raise exception 'Pago no encontrado o sin permiso' using errcode = '42501';
  end if;
  v_rol := kuadra.rol_en(v_pago.org_id);
  if v_rol is null or v_rol not in ('admin', 'cobrador') then
    raise exception 'Pago no encontrado o sin permiso' using errcode = '42501';
  end if;
  if v_pago.anulado_en is not null then
    raise exception 'El pago ya esta anulado' using errcode = '22023';
  end if;
  if v_pago.estado_verificacion = 'rechazado' then
    raise exception 'Un pago rechazado no se puede anular' using errcode = '22023';
  end if;

  if v_pago.sesion_caja_id is not null then
    select s.estado into v_estado from kuadra.sesiones_caja s where s.id = v_pago.sesion_caja_id;
  end if;

  if v_rol = 'admin' then
    if v_estado = 'cerrada' then
      raise exception 'La sesion de caja esta cerrada: el pago no se puede anular' using errcode = '55000';
    end if;
  else
    if v_pago.cobrador_id is distinct from v_uid or not kuadra.ruta_visible(v_pago.org_id, v_pago.ruta_id) then
      raise exception 'Pago no encontrado o sin permiso' using errcode = '42501';
    end if;
    if v_estado is distinct from 'abierta' then
      raise exception 'La sesion de caja no esta abierta' using errcode = '55000';
    end if;
    if v_pago.estado_verificacion not in ('no_aplica', 'por_verificar') then
      raise exception 'El pago ya fue verificado: solo un administrador puede anularlo' using errcode = '42501';
    end if;
    select o.config into v_config from kuadra.organizaciones o where o.id = v_pago.org_id;
    v_ventana := case
      when (v_config ->> 'ventana_anulacion_min') ~ '^[0-9]{1,4}$' then (v_config ->> 'ventana_anulacion_min')::integer
      else 10 end;
    if clock_timestamp() - v_pago.synced_at > make_interval(mins => v_ventana) then
      raise exception 'Fuera de la ventana de anulacion (% min): solo un administrador puede anular', v_ventana
        using errcode = '55000';
    end if;
  end if;

  update kuadra.pagos
     set anulado_en = now(), anulado_por = v_uid, motivo_anulacion = btrim(p_motivo)
   where id = v_pago.id;
  update kuadra.asignaciones_pago
     set revertida_en = now(), revertida_por = v_uid
   where pago_id = v_pago.id and revertida_en is null;
  get diagnostics v_n = row_count;

  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_pago.org_id, v_uid, 'anular_pago', 'pagos', v_pago.id,
          jsonb_build_object('motivo', btrim(p_motivo), 'rol', v_rol, 'monto', v_pago.monto,
                             'asignaciones_revertidas', v_n));
end
$$;

-- Aprueba o rechaza un pago digital por verificar. Rechazar exige motivo y revierte solo
-- las asignaciones de ese pago.
create or replace function kuadra.verificar_pago(p_pago_id uuid, p_aprobar boolean, p_motivo text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_pago kuadra.pagos%rowtype;
  v_rol  kuadra.rol_miembro;
  v_n    integer := 0;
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
    update kuadra.pagos
       set estado_verificacion = 'rechazado', verificado_por = v_uid, verificado_en = now(),
           motivo_rechazo = btrim(p_motivo)
     where id = v_pago.id;
    update kuadra.asignaciones_pago
       set revertida_en = now(), revertida_por = v_uid
     where pago_id = v_pago.id and revertida_en is null;
    get diagnostics v_n = row_count;
  end if;

  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_pago.org_id, v_uid, case when p_aprobar then 'verificar_pago' else 'rechazar_pago' end,
          'pagos', v_pago.id,
          jsonb_build_object('motivo', btrim(p_motivo), 'rol', v_rol, 'monto', v_pago.monto,
                             'asignaciones_revertidas', v_n));
end
$$;

-- Aprueba o rechaza un gasto que superaba el tope.
create or replace function kuadra.resolver_gasto(p_gasto_id uuid, p_aprobar boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_gasto kuadra.gastos%rowtype;
  v_rol   kuadra.rol_miembro;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  select * into v_gasto from kuadra.gastos where id = p_gasto_id for update;
  if not found then
    raise exception 'Gasto no encontrado o sin permiso' using errcode = '42501';
  end if;
  v_rol := kuadra.rol_en(v_gasto.org_id);
  if v_rol is null or v_rol not in ('admin', 'supervisor') or not kuadra.ruta_visible(v_gasto.org_id, v_gasto.ruta_id) then
    raise exception 'Gasto no encontrado o sin permiso' using errcode = '42501';
  end if;
  if not v_gasto.requiere_aprobacion or v_gasto.aprobado_en is not null or v_gasto.rechazado then
    raise exception 'El gasto no esta pendiente de aprobacion' using errcode = '55000';
  end if;

  if p_aprobar then
    update kuadra.gastos set aprobado_por = v_uid, aprobado_en = now() where id = v_gasto.id;
  else
    update kuadra.gastos set rechazado = true where id = v_gasto.id;
  end if;

  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_gasto.org_id, v_uid, case when p_aprobar then 'aprobar_gasto' else 'rechazar_gasto' end,
          'gastos', v_gasto.id, jsonb_build_object('rol', v_rol, 'monto', v_gasto.monto));
end
$$;

-- Cierra la sesion de caja: calcula el efectivo esperado y la diferencia y congela la sesion.
--   esperado = base + inyecciones + efectivo vigente + digital a cuenta del cobrador (no rechazado)
--              - desembolsos en efectivo - gastos aprobados - entregas parciales
-- Los movimientos de tipo base_inicial no se suman: la base es la columna base_inicial.
create or replace function kuadra.cerrar_sesion_caja(p_sesion_id uuid, p_efectivo_contado bigint)
returns table (o_esperado bigint, o_diferencia bigint)
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_ses        kuadra.sesiones_caja%rowtype;
  v_rol        kuadra.rol_miembro;
  v_iny        bigint;
  v_desem      bigint;
  v_entregas   bigint;
  v_efectivo   bigint;
  v_dig_cob    bigint;
  v_gastos     bigint;
  v_pendientes integer;
  v_esperado   bigint;
  v_dif        bigint;
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p_efectivo_contado is null or p_efectivo_contado < 0 then
    raise exception 'El efectivo contado debe ser un entero >= 0' using errcode = '22023';
  end if;

  select * into v_ses from kuadra.sesiones_caja where id = p_sesion_id for update;
  if not found then
    raise exception 'Sesion de caja no encontrada o sin permiso' using errcode = '42501';
  end if;
  v_rol := kuadra.rol_en(v_ses.org_id);
  if v_rol is null or v_rol not in ('admin', 'supervisor') or not kuadra.ruta_visible(v_ses.org_id, v_ses.ruta_id) then
    raise exception 'Sesion de caja no encontrada o sin permiso' using errcode = '42501';
  end if;
  if v_ses.estado = 'cerrada' then
    raise exception 'La sesion de caja ya esta cerrada' using errcode = '55000';
  end if;

  select count(*) into v_pendientes from kuadra.gastos g
   where g.sesion_caja_id = v_ses.id and g.requiere_aprobacion and g.aprobado_en is null and not g.rechazado;
  if v_pendientes > 0 then
    raise exception 'Hay % gasto(s) pendiente(s) de aprobacion: resuelvalos antes de cerrar', v_pendientes
      using errcode = '55000';
  end if;

  select coalesce(sum(m.monto) filter (where m.tipo = 'inyeccion'), 0),
         coalesce(sum(m.monto) filter (where m.tipo = 'desembolso_credito'), 0),
         coalesce(sum(m.monto) filter (where m.tipo = 'entrega_parcial'), 0)
    into v_iny, v_desem, v_entregas
    from kuadra.movimientos_caja m where m.sesion_caja_id = v_ses.id;

  select coalesce(sum(p.monto) filter (where p.metodo = 'efectivo'), 0),
         coalesce(sum(p.monto) filter (where p.metodo = 'digital' and p.cuenta_destino = 'cobrador'), 0)
    into v_efectivo, v_dig_cob
    from kuadra.pagos p
   where p.sesion_caja_id = v_ses.id and p.anulado_en is null and p.estado_verificacion <> 'rechazado';

  select coalesce(sum(g.monto), 0) into v_gastos
    from kuadra.gastos g
   where g.sesion_caja_id = v_ses.id and not g.rechazado
     and (not g.requiere_aprobacion or g.aprobado_en is not null);

  v_esperado := v_ses.base_inicial + v_iny + v_efectivo + v_dig_cob - v_desem - v_gastos - v_entregas;
  v_dif := p_efectivo_contado - v_esperado;

  update kuadra.sesiones_caja
     set efectivo_contado = p_efectivo_contado, efectivo_esperado = v_esperado, diferencia = v_dif,
         estado = 'cerrada', cerrada_por = v_uid, cerrada_en = now()
   where id = v_ses.id;

  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_ses.org_id, v_uid, 'cerrar_sesion_caja', 'sesiones_caja', v_ses.id,
          jsonb_build_object('efectivo_contado', p_efectivo_contado, 'efectivo_esperado', v_esperado,
                             'diferencia', v_dif, 'rol', v_rol));

  o_esperado := v_esperado;
  o_diferencia := v_dif;
  return next;
end
$$;

-- El admin de la organizacion revoca antes de tiempo una concesion de soporte.
create or replace function kuadra.revocar_soporte(p_concesion_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_org uuid;
begin
  select c.org_id into v_org from kuadra.concesiones_soporte c where c.id = p_concesion_id for update;
  if v_org is null or kuadra.rol_en(v_org) is distinct from 'admin' then
    raise exception 'Concesion no encontrada o sin permiso' using errcode = '42501';
  end if;
  update kuadra.concesiones_soporte set hasta = least(hasta, clock_timestamp()) where id = p_concesion_id;
  insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
  values (v_org, auth.uid(), 'revocar_soporte', 'concesiones_soporte', p_concesion_id, '{}'::jsonb);
end
$$;


-- ---------------------------------------------------------------------------
-- Privilegios
-- ---------------------------------------------------------------------------
revoke all on schema kuadra from public, anon;
grant usage on schema kuadra to authenticated, service_role;

revoke all on all tables in schema kuadra from public, anon, authenticated;
revoke all on all sequences in schema kuadra from public, anon, authenticated;
revoke all on all functions in schema kuadra from public, anon;

-- service_role (BYPASSRLS): acceso total; la inmutabilidad la imponen los triggers.
grant all on all tables in schema kuadra to service_role;
grant all on all sequences in schema kuadra to service_role;

-- authenticated: lectura (filtrada por RLS) e inserciones/actualizaciones selectivas.
grant select on
  kuadra.organizaciones, kuadra.membresias, kuadra.concesiones_soporte, kuadra.rutas,
  kuadra.ruta_supervisores, kuadra.clientes, kuadra.referencias_cliente, kuadra.novedades_cliente,
  kuadra.plantillas_credito, kuadra.creditos, kuadra.cuotas, kuadra.sesiones_caja, kuadra.pagos,
  kuadra.asignaciones_pago, kuadra.gastos, kuadra.movimientos_caja, kuadra.auditoria,
  kuadra.saldos_cuota
  to authenticated;
-- perfiles: sin columnas del PIN (intentos y bloqueo)
grant select (id, usuario, nombre, telefono, creado_en) on kuadra.perfiles to authenticated;
grant update (nombre, telefono) on kuadra.perfiles to authenticated;

grant update (nombre, zona_horaria, config) on kuadra.organizaciones to authenticated;
grant insert, update (rol, activo, tope_gasto_diario, tope_credito) on kuadra.membresias to authenticated;
grant insert on kuadra.concesiones_soporte to authenticated;
grant insert, update (nombre, cobrador_id, activa) on kuadra.rutas to authenticated;
grant insert, delete on kuadra.ruta_supervisores to authenticated;
grant insert, update (ruta_id, nombre, apodo, documento, telefono, telefono_2, direccion, lat, lng,
                      calificacion, cupo, bloqueado, motivo_bloqueo, consentimiento_datos_en,
                      consentimiento_canal, consentimiento_version_politica,
                      foto_fachada_path, foto_documento_path)
  on kuadra.clientes to authenticated;
grant insert, delete on kuadra.referencias_cliente to authenticated;
grant update (nombre, telefono, parentesco, es_codeudor) on kuadra.referencias_cliente to authenticated;
grant insert on kuadra.novedades_cliente to authenticated;
grant insert, update (nombre, activa, modalidad, frecuencia, cada_k_dias, num_cuotas, tasa_bp, dias_gracia,
                      mora_activa, mora_tasa_bp, excluir_domingos, excluir_festivos)
  on kuadra.plantillas_credito to authenticated;
grant insert on kuadra.sesiones_caja, kuadra.pagos, kuadra.gastos, kuadra.movimientos_caja to authenticated;
-- Sin UPDATE/DELETE directo sobre tablas financieras ni auditoria; sin INSERT en
-- creditos, cuotas, asignaciones_pago ni auditoria (funciones del servidor).

-- Funciones: solo authenticated y service_role
grant execute on function
  kuadra.es_plataforma_admin(), kuadra.rol_en(uuid), kuadra.tiene_rol(uuid, kuadra.rol_miembro[]),
  kuadra.ruta_visible(uuid, uuid), kuadra.soporte_activo(uuid), kuadra.sesion_acepta_registro(uuid, uuid),
  kuadra.anular_pago(uuid, text), kuadra.verificar_pago(uuid, boolean, text),
  kuadra.resolver_gasto(uuid, boolean), kuadra.cerrar_sesion_caja(uuid, bigint),
  kuadra.revocar_soporte(uuid)
  to authenticated, service_role;
