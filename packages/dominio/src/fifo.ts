/**
 * Asignación de abonos FIFO. REGLA EXACTA (idéntica a la función SQL del servidor):
 *
 *  1. saldo(cuota) = valor - pagado. Se ignoran las cuotas con saldo <= 0.
 *  2. Las cuotas se ordenan por (vencimiento ASC, numero ASC, id ASC).
 *  3. restante = monto. Para cada cuota en ese orden, mientras restante > 0:
 *       aplicado = min(restante, saldo); restante -= aplicado; se registra {cuotaId, aplicado}.
 *  4. sobrante = restante final (> 0 solo si el abono excede la deuda total).
 *
 * Estado de cuota: pagado = 0 -> pendiente; 0 < pagado < valor -> parcial; pagado >= valor -> pagada.
 * Todo en pesos enteros; monto debe ser un entero >= 0.
 */
export interface CuotaFifo {
  id: string;
  numero: number;
  vencimiento: string;
  valor: number;
  pagado: number;
}

export interface Asignacion {
  cuotaId: string;
  monto: number;
}

export interface ResultadoFifo {
  asignaciones: Asignacion[];
  sobrante: number;
}

export type EstadoCuota = 'pendiente' | 'parcial' | 'pagada';

export function estadoCuota(valor: number, pagado: number): EstadoCuota {
  if (pagado >= valor) return 'pagada';
  if (pagado > 0) return 'parcial';
  return 'pendiente';
}

export function ordenarCuotas<T extends Pick<CuotaFifo, 'id' | 'numero' | 'vencimiento'>>(
  cuotas: readonly T[],
): T[] {
  const cmp = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);
  return [...cuotas].sort(
    (a, b) => cmp(a.vencimiento, b.vencimiento) || cmp(a.numero, b.numero) || cmp(a.id, b.id),
  );
}

export function asignarAbono(cuotas: readonly CuotaFifo[], monto: number): ResultadoFifo {
  if (!Number.isSafeInteger(monto) || monto < 0) {
    throw new RangeError(`El monto del abono debe ser un entero >= 0: ${String(monto)}`);
  }
  const asignaciones: Asignacion[] = [];
  let restante = monto;
  for (const c of ordenarCuotas(cuotas)) {
    if (restante <= 0) break;
    const saldo = c.valor - c.pagado;
    if (saldo <= 0) continue;
    const aplicado = Math.min(restante, saldo);
    asignaciones.push({ cuotaId: c.id, monto: aplicado });
    restante -= aplicado;
  }
  return { asignaciones, sobrante: restante };
}

/** Devuelve las cuotas con las asignaciones aplicadas (útil para proyecciones y pruebas). */
export function aplicarAsignaciones(
  cuotas: readonly CuotaFifo[],
  asignaciones: readonly Asignacion[],
): CuotaFifo[] {
  const por = new Map<string, number>();
  for (const a of asignaciones) por.set(a.cuotaId, (por.get(a.cuotaId) ?? 0) + a.monto);
  return cuotas.map((c) => ({ ...c, pagado: c.pagado + (por.get(c.id) ?? 0) }));
}
