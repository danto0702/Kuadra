/** ¿Parece que se está registrando dos veces lo mismo? Solo advierte: decide la persona. */
import { conComprobante } from './saldo';
import type { PagoLocal } from './tipos';

export const VENTANA_REPETIDO_MS = 10 * 60_000;

/** `pagos`: los de UN cliente. Compara el total de cada cobro reciente. */
export function pagoRepetido(pagos: readonly PagoLocal[], monto: number, ahora: number): boolean {
  const totales = new Map<string, number>();
  for (const p of pagos) {
    if (!conComprobante(p) || ahora - p.creado_ms > VENTANA_REPETIDO_MS) continue;
    totales.set(p.grupo_pago_id, (totales.get(p.grupo_pago_id) ?? 0) + p.monto);
  }
  return [...totales.values()].includes(monto);
}
