import { asignarAbono, estadoCuota } from '@kuadra/dominio';
import type { EstadoCuota } from '@kuadra/dominio';
import type { Cuota, PagoLocal } from './tipos';

export interface CuotaVista extends Cuota {
  /** Pagado = lo del servidor + lo pendiente de subir (saldo provisional). */
  pagado: number;
  saldo: number;
  estadoCuota: EstadoCuota;
}

/** Un pago cuenta si no fue rechazado/anulado (ni por el servidor ni al sincronizar). */
export function pagoVigente(p: PagoLocal): boolean {
  return p.estado !== 'rechazado' && !p.anulado_en && p.estado_verificacion !== 'rechazado';
}

/** Solo lo vigente que fue plata tiene comprobante: la compensación de una renovación, no. */
export function conComprobante(p: PagoLocal): boolean {
  return pagoVigente(p) && (p.metodo as string) !== 'compensacion';
}

/** Pagos cuyo efecto aún NO está en las cuotas descargadas. */
export function pagosPorAplicar(pagos: readonly PagoLocal[]): PagoLocal[] {
  return pagos.filter((p) => !p.base_servidor && pagoVigente(p));
}

/**
 * Saldo provisional: parte de las cuotas del servidor y aplica encima, en orden de creación,
 * los pagos locales aún no incluidos, con la MISMA asignación FIFO del dominio.
 * Devuelve las cuotas por crédito.
 */
export function cuotasConPendientes(
  cuotas: readonly Cuota[],
  pagos: readonly PagoLocal[],
): Map<string, CuotaVista[]> {
  const porCredito = new Map<string, Cuota[]>();
  for (const c of cuotas) {
    const lista = porCredito.get(c.credito_id);
    if (lista) lista.push({ ...c });
    else porCredito.set(c.credito_id, [{ ...c }]);
  }
  const pendientes = pagosPorAplicar(pagos).sort((a, b) => a.creado_ms - b.creado_ms);
  for (const p of pendientes) {
    const lista = porCredito.get(p.credito_id);
    if (!lista) continue;
    const { asignaciones } = asignarAbono(lista, p.monto);
    for (const a of asignaciones) {
      const c = lista.find((x) => x.id === a.cuotaId);
      if (c) c.pagado += a.monto;
    }
  }
  const salida = new Map<string, CuotaVista[]>();
  for (const [credito, lista] of porCredito) {
    salida.set(
      credito,
      lista.map((c) => ({
        ...c,
        saldo: c.valor - c.pagado,
        estadoCuota: estadoCuota(c.valor, c.pagado),
      })),
    );
  }
  return salida;
}

export function saldoDe(cuotas: readonly CuotaVista[]): number {
  return cuotas.reduce((s, c) => s + Math.max(0, c.saldo), 0);
}
