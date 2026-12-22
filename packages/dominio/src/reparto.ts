/**
 * Reparto de un cobro entre varios créditos activos del mismo cliente.
 *
 * Se recorren las cuotas con saldo de TODOS los créditos por (vencimiento, orden del crédito,
 * número): primero lo más antiguo (lo que está por cobrar) y, si sobra, lo que sigue. Ningún
 * crédito recibe más de lo que debe y lo que exceda la deuda total queda como sobrante.
 */
import { ordenarCuotas, type CuotaFifo } from './fifo';

export interface CreditoAbierto {
  creditoId: string;
  cuotas: readonly CuotaFifo[];
}

export interface ParteCredito {
  creditoId: string;
  monto: number;
}

export interface ResultadoReparto {
  /** Solo créditos que reciben algo, en el orden en que se dieron. */
  reparto: ParteCredito[];
  sobrante: number;
}

export function repartirCobro(
  creditos: readonly CreditoAbierto[],
  monto: number,
): ResultadoReparto {
  if (!Number.isSafeInteger(monto) || monto < 0) {
    throw new RangeError(`El monto del cobro debe ser un entero >= 0: ${String(monto)}`);
  }
  const abiertas = creditos.flatMap((c, orden) =>
    ordenarCuotas(c.cuotas)
      .filter((q) => q.valor > q.pagado)
      .map((q, posicion) => ({ orden, posicion, q })),
  );
  abiertas.sort(
    (a, b) =>
      (a.q.vencimiento < b.q.vencimiento ? -1 : a.q.vencimiento > b.q.vencimiento ? 1 : 0) ||
      a.orden - b.orden ||
      a.posicion - b.posicion,
  );
  const por = new Map<number, number>();
  let restante = monto;
  for (const { orden, q } of abiertas) {
    if (restante <= 0) break;
    const aplicado = Math.min(restante, q.valor - q.pagado);
    por.set(orden, (por.get(orden) ?? 0) + aplicado);
    restante -= aplicado;
  }
  return {
    reparto: creditos.flatMap((c, i) =>
      por.has(i) ? [{ creditoId: c.creditoId, monto: por.get(i)! }] : [],
    ),
    sobrante: restante,
  };
}

/**
 * Cruza el reparto por crédito con las partes por método (cobro mixto): devuelve un pago por
 * crédito y método. Los créditos se llenan en orden con las partes en orden.
 */
export function cruzarPartes<P extends { monto: number }>(
  reparto: readonly ParteCredito[],
  partes: readonly P[],
): Array<P & ParteCredito> {
  const total = (l: readonly { monto: number }[]) => l.reduce((s, x) => s + x.monto, 0);
  if (total(reparto) !== total(partes)) {
    throw new RangeError('El reparto por crédito no suma lo mismo que las partes del cobro');
  }
  const salida: Array<P & ParteCredito> = [];
  const libres = partes.map((p) => p.monto);
  let i = 0;
  for (const r of reparto) {
    let falta = r.monto;
    while (falta > 0) {
      const usado = Math.min(falta, libres[i]!);
      if (usado > 0) salida.push({ ...partes[i]!, creditoId: r.creditoId, monto: usado });
      falta -= usado;
      libres[i]! -= usado;
      if (libres[i] === 0) i += 1;
    }
  }
  return salida;
}
