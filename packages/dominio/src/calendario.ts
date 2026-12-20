import { diaSemana, sumarDias, sumarMeses, type FechaISO } from './fechas';
import { esFestivo } from './festivos';

export type Frecuencia = 'diaria' | 'semanal' | 'quincenal' | 'mensual' | 'cada_k_dias';

export interface OpcionesCalendario {
  fechaInicio: FechaISO;
  frecuencia: Frecuencia;
  /** Obligatorio (entero >= 1) cuando frecuencia = 'cada_k_dias'. */
  cadaKDias?: number;
  numCuotas: number;
  excluirDomingos: boolean;
  excluirFestivos: boolean;
  pais?: string;
}

function excluida(f: FechaISO, o: OpcionesCalendario): boolean {
  if (o.excluirDomingos && diaSemana(f) === 0) return true;
  return o.excluirFestivos && esFestivo(f, o.pais ?? 'CO');
}

/** Primer día >= f que no esté excluido. */
function siguienteHabil(f: FechaISO, o: OpcionesCalendario): FechaISO {
  let x = f;
  while (excluida(x, o)) x = sumarDias(x, 1);
  return x;
}

/**
 * Genera las fechas de vencimiento. La primera cuota es el primer periodo después de
 * fechaInicio. Las fechas son estrictamente crecientes y nunca caen en días excluidos.
 */
export function generarVencimientos(o: OpcionesCalendario): FechaISO[] {
  if (!Number.isInteger(o.numCuotas) || o.numCuotas < 1) {
    throw new RangeError(`numCuotas debe ser un entero >= 1: ${String(o.numCuotas)}`);
  }
  let paso = 0;
  if (o.frecuencia === 'cada_k_dias') {
    if (!Number.isInteger(o.cadaKDias) || (o.cadaKDias ?? 0) < 1) {
      throw new RangeError('cadaKDias debe ser un entero >= 1 para la frecuencia cada_k_dias');
    }
    paso = o.cadaKDias as number;
  } else if (o.frecuencia === 'semanal') paso = 7;
  else if (o.frecuencia === 'quincenal') paso = 15;

  const res: FechaISO[] = [];
  if (o.frecuencia === 'diaria') {
    let actual = o.fechaInicio;
    for (let i = 0; i < o.numCuotas; i++) {
      actual = siguienteHabil(sumarDias(actual, 1), o);
      res.push(actual);
    }
    return res;
  }

  const diaAncla = Number(o.fechaInicio.slice(8, 10));
  for (let k = 1; k <= o.numCuotas; k++) {
    const nominal =
      o.frecuencia === 'mensual'
        ? sumarMeses(o.fechaInicio, k, diaAncla)
        : sumarDias(o.fechaInicio, paso * k);
    let f = siguienteHabil(nominal, o);
    const previa = res[res.length - 1];
    if (previa !== undefined && f <= previa) f = siguienteHabil(sumarDias(previa, 1), o);
    res.push(f);
  }
  return res;
}
