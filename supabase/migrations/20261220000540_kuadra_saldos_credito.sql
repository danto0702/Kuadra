-- Kuadra de PascalIA - Etapa 2B / migracion 9: vista de saldos por credito (security_invoker).
-- dias_mora = dias desde el vencimiento de la cuota con saldo mas antigua menos condiciones.dias_gracia
-- (minimo 0), con "hoy" en la zona horaria de la organizacion. Idempotente.
create or replace view kuadra.saldos_credito
with (security_invoker = true) as
select cr.id as credito_id, cr.org_id, cr.cliente_id, cr.ruta_id, cr.estado, cr.total,
       ag.pagado, ag.saldo, ag.cuotas_pagadas, ag.cuotas_pendientes,
       ag.proxima_cuota_vencimiento, ag.proxima_cuota_saldo,
       m.dias_mora,
       case
         when m.dias_mora = 0 then 'al_dia'
         when m.dias_mora <= 7 then '1_7'
         when m.dias_mora <= 15 then '8_15'
         when m.dias_mora <= 30 then '16_30'
         else 'mas_30'
       end as rango_aging
  from kuadra.creditos cr
  join kuadra.organizaciones o on o.id = cr.org_id
 cross join lateral (
   select coalesce(sum(sc.pagado), 0)::bigint as pagado,
          coalesce(sum(sc.saldo), 0)::bigint as saldo,
          (count(*) filter (where sc.saldo <= 0))::integer as cuotas_pagadas,
          (count(*) filter (where sc.saldo > 0))::integer as cuotas_pendientes,
          (array_agg(sc.vencimiento order by sc.vencimiento, sc.numero) filter (where sc.saldo > 0))[1]
            as proxima_cuota_vencimiento,
          (array_agg(sc.saldo order by sc.vencimiento, sc.numero) filter (where sc.saldo > 0))[1]
            as proxima_cuota_saldo
     from kuadra.saldos_cuota sc where sc.credito_id = cr.id) ag
 cross join lateral (
   select case
            when ag.proxima_cuota_vencimiento is null then 0
            else greatest(0,
                   (timezone(o.zona_horaria, now())::date - ag.proxima_cuota_vencimiento)
                   - case when (cr.condiciones ->> 'dias_gracia') ~ '^[0-9]{1,4}$'
                          then (cr.condiciones ->> 'dias_gracia')::integer else 0 end)
          end::integer as dias_mora) m;

revoke all on kuadra.saldos_credito from public, anon, authenticated;
grant select on kuadra.saldos_credito to authenticated;
grant all on kuadra.saldos_credito to service_role;
