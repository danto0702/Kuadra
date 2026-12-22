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
const BP_BIG = BigInt(BP);
const MAX_PESOS = BigInt(Number.MAX_SAFE_INTEGER);

/** Cociente num/den redondeado half-up (enteros no negativos, den > 0). */
export function redondeoMedio(num: number, den: number): number {
  return Math.floor((2 * num + den) / (2 * den));
}

// Los cálculos intermedios van en BigInt: capital·bp y los saldos pueden pasar de 2^53.
// Solo se vuelve a number al final, después de comprobar que el total es un entero seguro.
function redondeoMedioBig(num: bigint, den: bigint): bigint {
  return (2n * num + den) / (2n * den);
}

function interesPorBp(base: bigint, bp: bigint): bigint {
  return redondeoMedioBig(base * bp, BP_BIG);
}

/** Reparto de `total` en n cuotas enteras; el residuo va a la última. */
function repartoIgual(total: bigint, n: number): bigint[] {
  const nb = BigInt(n);
  let base = redondeoMedioBig(total, nb);
  if (total - (nb - 1n) * base <= 0n) base = total / nb;
  if (base <= 0n) {
    throw new RangeError(`El total (${total}) es demasiado pequeño para ${n} cuotas`);
  }
  const v = new Array<bigint>(n).fill(base);
  v[n - 1] = total - (nb - 1n) * base;
  return v;
}

function planSaldoInsoluto(capital: bigint, bp: bigint, n: number): bigint[] {
  const abono = capital / BigInt(n);
  if (abono <= 0n)
    throw new RangeError(`El capital (${capital}) es demasiado pequeño para ${n} cuotas`);
  let saldo = capital;
  const v: bigint[] = [];
  for (let i = 0; i < n; i++) {
    const interes = interesPorBp(saldo, bp);
    const cap = i === n - 1 ? saldo : abono;
    v.push(cap + interes);
    saldo -= cap;
  }
  return v;
}

/** Cuota francesa exacta (racional) redondeada half-up. */
function cuotaFrancesa(capital: bigint, bp: bigint, n: number): bigint {
  if (bp === 0n) return redondeoMedioBig(capital, BigInt(n));
  const f = BP_BIG + bp;
  const fn = f ** BigInt(n);
  const dn = BP_BIG ** BigInt(n);
  return redondeoMedioBig(capital * bp * fn, BP_BIG * (fn - dn));
}

/**
 * Amortiza con la cuota dada. Devuelve null si esa cuota agota el saldo antes de tiempo
 * (la última cuota quedaría <= 0).
 */
function simularFrancesa(capital: bigint, bp: bigint, n: number, cuota: bigint): bigint[] | null {
  let saldo = capital;
  const v: bigint[] = [];
  for (let i = 0; i < n - 1; i++) {
    saldo -= cuota - interesPorBp(saldo, bp);
    if (saldo <= 0n) return null;
    v.push(cuota);
  }
  v.push(saldo + interesPorBp(saldo, bp));
  return v;
}

/**
 * Usa la cuota francesa redondeada. Con tasas altas y muchos periodos, el peso que se redondea
 * se compone en cada periodo y puede agotar el saldo antes de la última cuota; en ese caso se
 * toma la MAYOR cuota que deja la última > 0. El saldo final decrece al subir la cuota, así que
 * se busca por bisección.
 */
function planCuotaFija(capital: bigint, bp: bigint, n: number): bigint[] {
  const francesa = cuotaFrancesa(capital, bp, n);
  if (francesa > 0n) {
    const directo = simularFrancesa(capital, bp, n, francesa);
    if (directo) return directo;
  }
  let mejor: bigint[] | null = null;
  let min = 1n;
  let max = francesa - 1n;
  while (min <= max) {
    const medio = (min + max) / 2n;
    const v = simularFrancesa(capital, bp, n, medio);
    if (v) {
      mejor = v;
      min = medio + 1n;
    } else {
      max = medio - 1n;
    }
  }
  if (!mejor) {
    throw new RangeError(`El capital (${capital}) es demasiado pequeño para ${n} cuotas`);
  }
  return mejor;
}

function aplicarRedondeo(valores: bigint[], r: number): bigint[] {
  if (!Number.isInteger(r) || r < 1)
    throw new RangeError(`redondearA debe ser un entero >= 1: ${r}`);
  if (r === 1) return valores;
  const rb = BigInt(r);
  const n = valores.length;
  const total = sumarTodo(valores);
  const out = valores.map((v) => ((v + rb - 1n) / rb) * rb);
  out[n - 1] = 0n;
  const ultima = total - sumarTodo(out);
  if (ultima <= 0n) {
    throw new RangeError(
      `El redondeo a ${r} deja la última cuota en ${ultima}; use un redondeo menor o menos cuotas`,
    );
  }
  out[n - 1] = ultima;
  return out;
}

function sumarTodo(valores: bigint[]): bigint {
  return valores.reduce((a, b) => a + b, 0n);
}

/** Rechaza con un mensaje claro los planes cuyo total no se puede representar con exactitud. */
function verificarTotal(total: bigint): void {
  if (total > MAX_PESOS) {
    throw new RangeError(
      'El total del crédito supera el máximo de pesos que se puede calcular con exactitud; ' +
        'reduzca el capital, la tasa o el número de cuotas',
    );
  }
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

  const capitalBig = BigInt(capital);
  const bp = BigInt(e.tasaBp);
  let valores: bigint[];
  if (e.modalidad === 'abono_libre') {
    const total = capitalBig + interesPorBp(capitalBig, bp);
    verificarTotal(total);
    return {
      interesTotal: pesos(Number(total - capitalBig)),
      total: pesos(Number(total)),
      cuotas: [{ numero: 1, vencimiento: ultimoVenc, valor: pesos(Number(total)) }],
    };
  }
  if (e.modalidad === 'tasa_fija_capital') {
    valores = repartoIgual(capitalBig + interesPorBp(capitalBig, bp), n);
  } else if (e.modalidad === 'saldo_insoluto') {
    valores = planSaldoInsoluto(capitalBig, bp, n);
  } else {
    valores = planCuotaFija(capitalBig, bp, n);
  }
  // Antes del redondeo comercial: redondear no cambia el total.
  verificarTotal(sumarTodo(valores));
  if (e.redondearA !== undefined) valores = aplicarRedondeo(valores, e.redondearA);

  const total = sumarTodo(valores);
  return {
    interesTotal: pesos(Number(total - capitalBig)),
    total: pesos(Number(total)),
    cuotas: valores.map((v, i) => ({
      numero: i + 1,
      vencimiento: vencimientos[i] as FechaISO,
      valor: pesos(Number(v)),
    })),
  };
}
