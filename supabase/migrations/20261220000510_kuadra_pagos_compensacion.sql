-- Kuadra de PascalIA - Etapa 2B / migracion 6: reglas de pagos para 'compensacion'.
-- Compensacion = pago interno de oficina que liquida el saldo de un credito renovado:
-- origen 'oficina', estado 'no_aplica', sin cuenta destino, sin sesion de caja, sin referencia.
-- Idempotente (drop constraint if exists + add).

alter table kuadra.pagos drop constraint if exists pagos_cuenta_destino_chk;
alter table kuadra.pagos add constraint pagos_cuenta_destino_chk check (
  (metodo = 'digital' and cuenta_destino is not null)
  or (metodo in ('efectivo', 'compensacion') and cuenta_destino is null));

alter table kuadra.pagos drop constraint if exists pagos_estado_metodo_chk;
alter table kuadra.pagos add constraint pagos_estado_metodo_chk check (
  (metodo in ('efectivo', 'compensacion') and estado_verificacion = 'no_aplica')
  or (metodo = 'digital' and estado_verificacion <> 'no_aplica'));

alter table kuadra.pagos drop constraint if exists pagos_compensacion_chk;
alter table kuadra.pagos add constraint pagos_compensacion_chk check (
  metodo <> 'compensacion'
  or (origen = 'oficina' and sesion_caja_id is null and referencia is null and cuenta_destino is null));

-- La compensacion solo la crea el servidor (renovar_credito): la API no la inserta directamente.
-- Se recrea la politica de insercion agregando esa condicion (resto identico a la migracion 2).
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
                where cr.org_id = pagos.org_id and cr.id = pagos.credito_id and cr.ruta_id = pagos.ruta_id)
    and (sesion_caja_id is null or kuadra.sesion_acepta_registro(org_id, sesion_caja_id)));

-- Una compensacion no se anula (el credito anterior quedo refinanciado).
create or replace function kuadra.pagos_compensacion_firme()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.metodo = 'compensacion' and new.anulado_en is not null then
    raise exception 'Un pago de compensacion no se puede anular' using errcode = '55000';
  end if;
  return new;
end
$$;

drop trigger if exists pagos_compensacion_firme on kuadra.pagos;
create trigger pagos_compensacion_firme before update on kuadra.pagos
  for each row execute function kuadra.pagos_compensacion_firme();
alter table kuadra.pagos enable always trigger pagos_compensacion_firme;

revoke all on function kuadra.pagos_compensacion_firme() from public, anon, authenticated;
