import { generarVencimientos, type OpcionesCalendario } from './calendario';
import { pesos, type Pesos } from './dinero';
import type { FechaISO } from './fechas';

export type Modalidad = 'tasa_fija_capital' | 'saldo_insoluto' | 'cuota_fija' | 'abono_libre';

export interface EntradaPlan extends OpcionesCalendario {
  capital: Pesos | number;
  modalidad: Modalidad;
  /**
   * Puntos básicos enteros (100 bp = 1 %). En tasa_fija_capital y abono_libre es la tasa TOTAL
   * sobre el crédito; en saldo_insoluto y cuota_fija es la tasa POR PERIODO.
   */
  tasaBp: number;
  /** Redondea hacia arriba cada cuota (salvo la última) a múltiplos de este valor en pesos. */
  redondearA?: number;
}

export interface CuotaPlan {
  numero: number;
  vencimiento: FechaISO;
  valor: Pesos;
}

export interface Plan {
  interesTotal: Pesos;
  total: Pesos;
  cuotas: CuotaPlan[];
}

const BP = 10_000;

/** Cociente num/den redondeado half-up (enteros no negativos, den > 0). */
export function redondeoMedio(num: number, den: number): number {
  return Math.floor((2 * num + den) / (2 * den));
}

function redondeoMedioBig(num: bigint, den: bigint): bigint {
  return (2n * num + den) / (2n * den);
}

function interesPorBp(base: number, bp: number): number {
  return redondeoMedio(base * bp, BP);
}

/** Reparto de `total` en n cuotas enteras; el residuo va a la última. */
function repartoIgual(total: number, n: number): number[] {
  let base = redondeoMedio(total, n);
  if (total - (n - 1) * base <= 0) base = Math.floor(total / n);
  if (base <= 0) {
    throw new RangeError(`El total (${total}) es demasiado pequeño para ${n} cuotas`);
  }
  const v = new Array<number>(n).fill(base);
  v[n - 1] = total - (n - 1) * base;
  return v;
}

function planSaldoInsoluto(capital: number, bp: number, n: number): number[] {
  const abono = Math.floor(capital / n);
  if (abono <= 0)
    throw new RangeError(`El capital (${capital}) es demasiado pequeño para ${n} cuotas`);
  let saldo = capital;
  const v: number[] = [];
  for (let i = 0; i < n; i++) {
    const interes = interesPorBp(saldo, bp);
    const cap = i === n - 1 ? saldo : abono;
    v.push(cap + interes);
    saldo -= cap;
  }
  return v;
}

/** Cuota francesa exacta (racional) redondeada half-up. */
function cuotaFrancesa(capital: number, bp: number, n: number): number {
  if (bp === 0) return redondeoMedio(capital, n);
  const D = BigInt(BP);
  const b = BigInt(bp);
  const f = D + b;
  const fn = f ** BigInt(n);
  const dn = D ** BigInt(n);
  return Number(redondeoMedioBig(BigInt(capital) * b * fn, D * (fn - dn)));
}

function simularFrancesa(capital: number, bp: number, n: number, cuota: number): number[] {
  let saldo = capital;
  const v: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    saldo -= cuota - interesPorBp(saldo, bp);
    v.push(cuota);
  }
  v.push(saldo + interesPorBp(saldo, bp));
  return v;
}

function planCuotaFija(capital: number, bp: number, n: number): number[] {
  let cuota = cuotaFrancesa(capital, bp, n);
  for (;;) {
    if (cuota <= 0) throw new RangeError('No se pudo generar un plan de cuota fija válido');
    const v = simularFrancesa(capital, bp, n, cuota);
    const ultima = v[n - 1] as number;
    if (ultima > 0) return v;
    cuota -= Math.max(1, Math.ceil((1 - ultima) / Math.max(1, n - 1)));
  }
}

function aplicarRedondeo(valores: number[], r: number): number[] {
  if (!Number.isInteger(r) || r < 1)
    throw new RangeError(`redondearA debe ser un entero >= 1: ${r}`);
  if (r === 1) return valores;
  const n = valores.length;
  const total = valores.reduce((a, b) => a + b, 0);
  const out = valores.map((v) => Math.ceil(v / r) * r);
  out[n - 1] = 0;
  const ultima = total - out.reduce((a, b) => a + b, 0);
  if (ultima <= 0) {
    throw new RangeError(
      `El redondeo a ${r} deja la última cuota en ${ultima}; use un redondeo menor o menos cuotas`,
    );
  }
  out[n - 1] = ultima;
  return out;
}

export function generarPlan(e: EntradaPlan): Plan {
  const capital = Number(e.capital);
  if (!Number.isSafeInteger(capital) || capital <= 0) {
    throw new RangeError(`El capital debe ser un entero > 0: ${String(e.capital)}`);
  }
  if (!Number.isSafeInteger(e.tasaBp) || e.tasaBp < 0) {
    throw new RangeError(`La tasa (bp) debe ser un entero >= 0: ${String(e.tasaBp)}`);
  }
  const vencimientos = generarVencimientos(e);
  const n = e.numCuotas;
  const ultimoVenc = vencimientos[n - 1] as FechaISO;

  let valores: number[];
  if (e.modalidad === 'abono_libre') {
    const interes = interesPorBp(capital, e.tasaBp);
    return {
      interesTotal: pesos(interes),
      total: pesos(capital + interes),
      cuotas: [{ numero: 1, vencimiento: ultimoVenc, valor: pesos(capital + interes) }],
    };
  }
  if (e.modalidad === 'tasa_fija_capital') {
    valores = repartoIgual(capital + interesPorBp(capital, e.tasaBp), n);
  } else if (e.modalidad === 'saldo_insoluto') {
    valores = planSaldoInsoluto(capital, e.tasaBp, n);
  } else {
    valores = planCuotaFija(capital, e.tasaBp, n);
  }
  if (e.redondearA !== undefined) valores = aplicarRedondeo(valores, e.redondearA);

  const total = valores.reduce((a, b) => a + b, 0);
  return {
    interesTotal: pesos(total - capital),
    total: pesos(total),
    cuotas: valores.map((v, i) => ({
      numero: i + 1,
      vencimiento: vencimientos[i] as FechaISO,
      valor: pesos(v),
    })),
  };
}
