-- Kuadra de PascalIA - Etapa 2B / migracion 7: asignacion FIFO autoritativa en el servidor.
-- Regla (identica al motor TypeScript): cuotas ordenadas por (vencimiento, numero); para cada
-- cuota con saldo > 0 se toma min(saldo, restante). El saldo de una cuota es
-- valor - asignaciones no revertidas de pagos no anulados ni rechazados.
-- Un sobrante (credito ya pagado o sobrepago por sincronizacion concurrente) NO rechaza el pago:
-- queda sin asignar y se audita como 'saldo_a_favor'. Idempotente.

-- ---------------------------------------------------------------------------
-- Indices para FIFO y saldos
-- ---------------------------------------------------------------------------
create index if not exists cuotas_credito_venc_idx on kuadra.cuotas (credito_id, vencimiento, numero);
create index if not exists asignaciones_credito_idx on kuadra.asignaciones_pago (org_id, credito_id) where revertida_en is null;
-- saldos_cuota filtra por cuota_id sin org_id: indice dedicado (cubre monto y pago).
create index if not exists asignaciones_cuota_solo_idx on kuadra.asignaciones_pago (cuota_id)
  include (monto, pago_id) where revertida_en is null;
create index if not exists asignaciones_pago_solo_idx on kuadra.asignaciones_pago (pago_id) include (monto) where revertida_en is null;

-- ---------------------------------------------------------------------------
-- Registro de pagos ya procesados por el motor (distingue "sobrante" de "pago antiguo sin asignar")
-- ---------------------------------------------------------------------------
create table if not exists kuadra.pagos_asignados (
  pago_id       uuid primary key,
  org_id        uuid not null references kuadra.organizaciones (id),
  credito_id    uuid not null,
  procesado_en  timestamptz not null default now(),
  constraint pagos_asignados_pago_fk foreign key (org_id, pago_id, credito_id)
    references kuadra.pagos (org_id, id, credito_id)
);
create index if not exists pagos_asignados_credito_idx on kuadra.pagos_asignados (org_id, credito_id);

alter table kuadra.pagos_asignados enable row level security;
alter table kuadra.pagos_asignados force row level security;
drop policy if exists dueno_migraciones on kuadra.pagos_asignados;
do $$ begin
  execute format('create policy dueno_migraciones on kuadra.pagos_asignados as permissive for all to %I using (true) with check (true)', current_user);
end $$;
drop policy if exists pagos_asignados_sel on kuadra.pagos_asignados;
create policy pagos_asignados_sel on kuadra.pagos_asignados for select to authenticated
  using (exists (select 1 from kuadra.pagos p
                 where p.org_id = pagos_asignados.org_id and p.id = pagos_asignados.pago_id));

revoke all on kuadra.pagos_asignados from public, anon, authenticated;
grant select on kuadra.pagos_asignados to authenticated;
grant all on kuadra.pagos_asignados to service_role;

drop trigger if exists zz_no_delete on kuadra.pagos_asignados;
create trigger zz_no_delete before delete on kuadra.pagos_asignados
  for each row execute function kuadra.bloquear_borrado();
alter table kuadra.pagos_asignados enable always trigger zz_no_delete;
drop trigger if exists zz_no_truncate on kuadra.pagos_asignados;
create trigger zz_no_truncate before truncate on kuadra.pagos_asignados
  for each statement execute function kuadra.bloquear_borrado();
alter table kuadra.pagos_asignados enable always trigger zz_no_truncate;

-- ---------------------------------------------------------------------------
-- Estado del credito: pagado <-> activo segun el saldo (no toca refinanciado/castigado/anulado)
-- ---------------------------------------------------------------------------
create or replace function kuadra.recalcular_estado_credito(p_credito_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_cr     kuadra.creditos%rowtype;
  v_valor  bigint;
  v_cuotas integer;
  v_pagado bigint;
  v_saldo  bigint;
begin
  select * into v_cr from kuadra.creditos where id = p_credito_id;
  if not found or v_cr.estado not in ('activo', 'pagado') then
    return;
  end if;
  select count(*), coalesce(sum(c.valor), 0) into v_cuotas, v_valor
    from kuadra.cuotas c where c.credito_id = p_credito_id;
  if v_cuotas = 0 then
    return;
  end if;
  select coalesce(sum(a.monto), 0) into v_pagado
    from kuadra.asignaciones_pago a
    join kuadra.pagos p on p.id = a.pago_id
   where a.credito_id = p_credito_id and a.revertida_en is null
     and p.anulado_en is null and p.estado_verificacion <> 'rechazado';
  v_saldo := v_valor - v_pagado;

  if v_cr.estado = 'activo' and v_saldo <= 0 then
    update kuadra.creditos set estado = 'pagado' where id = v_cr.id;
    insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
    values (v_cr.org_id, auth.uid(), 'paz_y_salvo', 'creditos', v_cr.id, jsonb_build_object('total', v_cr.total));
  elsif v_cr.estado = 'pagado' and v_saldo > 0 then
    update kuadra.creditos set estado = 'activo' where id = v_cr.id;
    insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
    values (v_cr.org_id, auth.uid(), 'reactivar_credito', 'creditos', v_cr.id, jsonb_build_object('saldo', v_saldo));
  end if;
end
$$;

create or replace function kuadra.trg_asignaciones_estado()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform kuadra.recalcular_estado_credito(new.credito_id);
  return null;
end
$$;

drop trigger if exists zzz_asignaciones_estado on kuadra.asignaciones_pago;
create trigger zzz_asignaciones_estado after insert or update on kuadra.asignaciones_pago
  for each row execute function kuadra.trg_asignaciones_estado();
alter table kuadra.asignaciones_pago enable always trigger zzz_asignaciones_estado;

-- ---------------------------------------------------------------------------
-- asignar_pago: asigna (FIFO) la parte aun no asignada de un pago vigente. Devuelve el sobrante.
-- ---------------------------------------------------------------------------
create or replace function kuadra.asignar_pago(p_pago_id uuid)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_p     kuadra.pagos%rowtype;
  v_nuevo boolean;
  v_asig  bigint;
  v_rest  bigint;
  v_toma  bigint;
  r       record;
begin
  select * into v_p from kuadra.pagos where id = p_pago_id;
  if not found then
    raise exception 'Pago no encontrado' using errcode = 'P0002';
  end if;

  -- Bloqueo determinista de las cuotas del credito: serializa pagos concurrentes del mismo credito.
  perform 1 from kuadra.cuotas c where c.credito_id = v_p.credito_id order by c.vencimiento, c.numero for update;

  -- Se relee tras el bloqueo (puede haberse anulado o rechazado mientras esperaba).
  select * into v_p from kuadra.pagos where id = p_pago_id;
  if v_p.anulado_en is not null or v_p.estado_verificacion = 'rechazado' then
    return 0;
  end if;

  insert into kuadra.pagos_asignados (pago_id, org_id, credito_id) values (v_p.id, v_p.org_id, v_p.credito_id)
    on conflict (pago_id) do nothing;
  get diagnostics v_asig = row_count;
  v_nuevo := v_asig = 1;

  select coalesce(sum(a.monto), 0) into v_asig
    from kuadra.asignaciones_pago a where a.pago_id = v_p.id and a.revertida_en is null;
  v_rest := v_p.monto - v_asig;

  for r in
    select c.id as cuota_id,
           c.valor - coalesce(s.pagado, 0) as saldo
      from kuadra.cuotas c
      left join lateral (
        select sum(a.monto) as pagado
          from kuadra.asignaciones_pago a
          join kuadra.pagos pp on pp.id = a.pago_id
         where a.cuota_id = c.id and a.revertida_en is null
           and pp.anulado_en is null and pp.estado_verificacion <> 'rechazado') s on true
     where c.credito_id = v_p.credito_id
     order by c.vencimiento, c.numero
  loop
    exit when v_rest <= 0;
    continue when r.saldo <= 0;
    v_toma := least(r.saldo, v_rest);
    insert into kuadra.asignaciones_pago (org_id, pago_id, cuota_id, credito_id, monto)
    values (v_p.org_id, v_p.id, r.cuota_id, v_p.credito_id, v_toma);
    v_rest := v_rest - v_toma;
  end loop;

  if v_rest > 0 and v_nuevo then
    insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
    values (v_p.org_id, auth.uid(), 'saldo_a_favor', 'pagos', v_p.id,
            jsonb_build_object('sobrante', v_rest, 'monto', v_p.monto, 'asignado', v_p.monto - v_rest,
                               'credito_id', v_p.credito_id));
  end if;
  return v_rest;
end
$$;

create or replace function kuadra.trg_pagos_asignar()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform kuadra.asignar_pago(new.id);
  return null;
end
$$;

drop trigger if exists zzz_pagos_asignar on kuadra.pagos;
create trigger zzz_pagos_asignar after insert on kuadra.pagos
  for each row execute function kuadra.trg_pagos_asignar();
alter table kuadra.pagos enable always trigger zzz_pagos_asignar;

-- ---------------------------------------------------------------------------
-- Reaplicar sobrantes (pagos posteriores sin asignar completa) en orden de pago (synced_at, id).
-- ---------------------------------------------------------------------------
create or replace function kuadra.reaplicar_sobrantes_interno(p_credito_id uuid)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_org    uuid;
  v_total  bigint := 0;
  v_antes  bigint;
  v_resto  bigint;
  r        record;
begin
  select cr.org_id into v_org from kuadra.creditos cr where cr.id = p_credito_id;
  if v_org is null then
    return 0;
  end if;
  perform 1 from kuadra.cuotas c where c.credito_id = p_credito_id order by c.vencimiento, c.numero for update;

  for r in
    select p.id, p.monto,
           p.monto - coalesce((select sum(a.monto) from kuadra.asignaciones_pago a
                                where a.pago_id = p.id and a.revertida_en is null), 0) as pendiente
      from kuadra.pagos p
      join kuadra.pagos_asignados pa on pa.pago_id = p.id
     where p.credito_id = p_credito_id and p.anulado_en is null and p.estado_verificacion <> 'rechazado'
     order by p.synced_at, p.id
  loop
    continue when r.pendiente <= 0;
    v_antes := r.pendiente;
    v_resto := kuadra.asignar_pago(r.id);
    if v_antes - v_resto > 0 then
      v_total := v_total + (v_antes - v_resto);
      insert into kuadra.auditoria (org_id, actor, accion, tabla, fila_id, datos)
      values (v_org, auth.uid(), 'reaplicar_sobrante', 'pagos', r.id,
              jsonb_build_object('reaplicado', v_antes - v_resto, 'sobrante_restante', v_resto,
                                 'credito_id', p_credito_id));
    end if;
  end loop;
  return v_total;
end
$$;

-- Version publica: solo admin/supervisor de la ruta (o servicio sin usuario). Devuelve lo reaplicado.
create or replace function kuadra.reaplicar_sobrantes(p_credito_id uuid)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_cr kuadra.creditos%rowtype;
begin
  select * into v_cr from kuadra.creditos where id = p_credito_id;
  if not found then
    raise exception 'Credito no encontrado o sin permiso' using errcode = '42501';
  end if;
  if auth.uid() is not null
     and not (kuadra.tiene_rol(v_cr.org_id, array['admin', 'supervisor']::kuadra.rol_miembro[])
              and kuadra.ruta_visible(v_cr.org_id, v_cr.ruta_id)) then
    raise exception 'Credito no encontrado o sin permiso' using errcode = '42501';
  end if;
  return kuadra.reaplicar_sobrantes_interno(p_credito_id);
end
$$;

-- Al anular o rechazar un pago, los sobrantes de pagos posteriores se reaplican solos.
create or replace function kuadra.trg_pagos_reaplicar()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform kuadra.reaplicar_sobrantes_interno(new.credito_id);
  perform kuadra.recalcular_estado_credito(new.credito_id);
  return null;
end
$$;

drop trigger if exists zzz_pagos_reaplicar on kuadra.pagos;
create trigger zzz_pagos_reaplicar after update on kuadra.pagos
  for each row
  when ((old.anulado_en is null and new.anulado_en is not null)
        or (old.estado_verificacion <> 'rechazado' and new.estado_verificacion = 'rechazado'))
  execute function kuadra.trg_pagos_reaplicar();
alter table kuadra.pagos enable always trigger zzz_pagos_reaplicar;

-- ---------------------------------------------------------------------------
-- Vista de saldos a favor (pagos vigentes con parte sin asignar)
-- ---------------------------------------------------------------------------
create or replace view kuadra.pagos_saldo_a_favor
with (security_invoker = true) as
select p.id as pago_id, p.org_id, p.credito_id, p.cliente_id, p.ruta_id,
       p.monto, a.asignado, (p.monto - a.asignado)::bigint as sobrante
  from kuadra.pagos p
  join kuadra.pagos_asignados pa on pa.pago_id = p.id
 cross join lateral (
   select coalesce(sum(x.monto), 0)::bigint as asignado
     from kuadra.asignaciones_pago x where x.pago_id = p.id and x.revertida_en is null) a
 where p.anulado_en is null and p.estado_verificacion <> 'rechazado' and p.monto > a.asignado;

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
revoke all on function
  kuadra.recalcular_estado_credito(uuid), kuadra.trg_asignaciones_estado(), kuadra.asignar_pago(uuid),
  kuadra.trg_pagos_asignar(), kuadra.reaplicar_sobrantes_interno(uuid), kuadra.reaplicar_sobrantes(uuid),
  kuadra.trg_pagos_reaplicar()
  from public, anon, authenticated;
grant execute on function kuadra.reaplicar_sobrantes(uuid) to authenticated, service_role;
revoke all on kuadra.pagos_saldo_a_favor from public, anon, authenticated;
grant select on kuadra.pagos_saldo_a_favor to authenticated;
grant all on kuadra.pagos_saldo_a_favor to service_role;
