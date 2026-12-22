/** Solicitud de `crear_credito` / `renovar_credito` (docs/CONTRATO_API.md y migración 530). */
import type { Plan } from '@kuadra/dominio';
import type { Condiciones } from './plantillas';

export type MetodoDesembolso = 'efectivo' | 'transferencia' | 'ninguno';

export interface DatosCredito {
  id: string;
  orgId: string;
  clienteId: string;
  rutaId: string;
  plantillaId: string | null;
  condiciones: Condiciones;
  capital: number;
  fechaInicio: string;
  plan: Plan;
  metodo: MetodoDesembolso;
  sesionCajaId: string | null;
  refinanciadoDesdeId?: string;
}

export function solicitudCredito(d: DatosCredito): Record<string, unknown> {
  return {
    id: d.id,
    org_id: d.orgId,
    cliente_id: d.clienteId,
    ruta_id: d.rutaId,
    plantilla_id: d.plantillaId,
    condiciones: d.condiciones,
    capital: d.capital,
    interes_total: Number(d.plan.interesTotal),
    fecha_inicio: d.fechaInicio,
    cuotas: d.plan.cuotas.map((c) => ({
      numero: c.numero,
      vencimiento: c.vencimiento,
      valor: Number(c.valor),
    })),
    desembolso:
      d.metodo === 'efectivo'
        ? { metodo: d.metodo, sesion_caja_id: d.sesionCajaId }
        : { metodo: d.metodo },
    ...(d.refinanciadoDesdeId ? { refinanciado_desde_id: d.refinanciadoDesdeId } : {}),
  };
}
