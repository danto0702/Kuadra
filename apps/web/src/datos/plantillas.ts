/** Condiciones de un crédito: formulario, validación y plan de cuotas con el motor compartido. */
import { generarPlan } from '@kuadra/dominio';
import type { Frecuencia, Modalidad, Plan } from '@kuadra/dominio';

export interface Condiciones {
  modalidad: Modalidad;
  frecuencia: Frecuencia;
  cada_k_dias?: number;
  num_cuotas: number;
  tasa_bp: number;
  dias_gracia: number;
  mora_activa: boolean;
  mora_tasa_bp?: number;
  excluir_domingos: boolean;
  excluir_festivos: boolean;
}

export const MODALIDADES: Array<[Modalidad, string, string]> = [
  [
    'tasa_fija_capital',
    'Interés fijo sobre lo prestado',
    'La tasa es por todo el crédito y se reparte en cuotas iguales.',
  ],
  [
    'saldo_insoluto',
    'Interés sobre el saldo (cuotas que bajan)',
    'La tasa es por periodo y se cobra sobre lo que falta por pagar.',
  ],
  ['cuota_fija', 'Cuota fija sobre el saldo', 'La tasa es por periodo y la cuota no cambia.'],
  [
    'abono_libre',
    'Abonos libres con fecha límite',
    'La tasa es por todo el crédito; se paga en abonos antes de la fecha final.',
  ],
];

export const FRECUENCIAS: Array<[Frecuencia, string]> = [
  ['diaria', 'Diaria'],
  ['semanal', 'Semanal'],
  ['quincenal', 'Quincenal'],
  ['mensual', 'Mensual'],
  ['cada_k_dias', 'Cada cierto número de días'],
];

export const MAX_CUOTAS = 730;

export interface FormCondiciones {
  modalidad: Modalidad;
  frecuencia: Frecuencia;
  cadaK: string;
  cuotas: string;
  tasa: string;
  gracia: string;
  mora: boolean;
  moraTasa: string;
  domingos: boolean;
  festivos: boolean;
}

export const FORM_INICIAL: FormCondiciones = {
  modalidad: 'tasa_fija_capital',
  frecuencia: 'diaria',
  cadaK: '',
  cuotas: '',
  tasa: '',
  gracia: '0',
  mora: false,
  moraTasa: '',
  domingos: true,
  festivos: false,
};

/** "2,5" o "2.5" (por ciento) -> 250 puntos básicos, sin pasar por flotantes. */
export function leerPorcentaje(texto: string): number | null {
  const m = /^(\d{1,5})(?:[.,](\d{1,2}))?$/.exec(texto.trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

export function porcentajeTxt(bp: number): string {
  const resto = bp % 100;
  const entero = (bp - resto) / 100;
  if (resto === 0) return String(entero);
  return `${entero},${String(resto).padStart(2, '0').replace(/0$/, '')}`;
}

export type ErroresCondiciones = Partial<
  Record<'cadaK' | 'cuotas' | 'tasa' | 'gracia' | 'moraTasa', string>
>;

const entero = (t: string) => (/^\d{1,4}$/.test(t.trim()) ? Number(t) : null);

export function condicionesDe(f: FormCondiciones): {
  condiciones: Condiciones | null;
  errores: ErroresCondiciones;
} {
  const errores: ErroresCondiciones = {};
  const cuotas = entero(f.cuotas);
  const tasa = leerPorcentaje(f.tasa);
  const gracia = entero(f.gracia);
  const cadaK = f.frecuencia === 'cada_k_dias' ? entero(f.cadaK) : null;
  const moraTasa = f.mora ? leerPorcentaje(f.moraTasa) : null;
  if (cuotas === null || cuotas < 1 || cuotas > MAX_CUOTAS) {
    errores.cuotas = `Escribe cuántas cuotas (1 a ${MAX_CUOTAS}).`;
  }
  if (tasa === null) errores.tasa = 'Escribe la tasa en porcentaje, por ejemplo 20 o 2,5.';
  if (gracia === null) errores.gracia = 'Escribe los días de gracia (0 si no das).';
  if (f.frecuencia === 'cada_k_dias' && (cadaK === null || cadaK < 1)) {
    errores.cadaK = 'Escribe cada cuántos días se paga.';
  }
  if (f.mora && moraTasa === null) errores.moraTasa = 'Escribe la tasa de mora en porcentaje.';
  if (Object.keys(errores).length > 0) return { condiciones: null, errores };
  return {
    condiciones: {
      modalidad: f.modalidad,
      frecuencia: f.frecuencia,
      ...(cadaK !== null ? { cada_k_dias: cadaK } : {}),
      num_cuotas: cuotas!,
      tasa_bp: tasa!,
      dias_gracia: gracia!,
      mora_activa: f.mora,
      ...(moraTasa !== null ? { mora_tasa_bp: moraTasa } : {}),
      excluir_domingos: f.domingos,
      excluir_festivos: f.festivos,
    },
    errores,
  };
}

/** Condiciones tal como van en `creditos.condiciones`, a partir de una plantilla guardada. */
export function condicionesDePlantilla(p: {
  modalidad: Modalidad;
  frecuencia: Frecuencia;
  cada_k_dias?: number | null;
  num_cuotas: number;
  tasa_bp: number;
  dias_gracia: number;
  mora_activa: boolean;
  mora_tasa_bp?: number | null;
  excluir_domingos: boolean;
  excluir_festivos: boolean;
}): Condiciones {
  return {
    modalidad: p.modalidad,
    frecuencia: p.frecuencia,
    ...(p.frecuencia === 'cada_k_dias' && p.cada_k_dias ? { cada_k_dias: p.cada_k_dias } : {}),
    num_cuotas: p.num_cuotas,
    tasa_bp: p.tasa_bp,
    dias_gracia: p.dias_gracia,
    mora_activa: p.mora_activa,
    ...(p.mora_activa && p.mora_tasa_bp != null ? { mora_tasa_bp: p.mora_tasa_bp } : {}),
    excluir_domingos: p.excluir_domingos,
    excluir_festivos: p.excluir_festivos,
  };
}

export function formDe(c: Condiciones): FormCondiciones {
  return {
    modalidad: c.modalidad,
    frecuencia: c.frecuencia,
    cadaK: c.cada_k_dias ? String(c.cada_k_dias) : '',
    cuotas: String(c.num_cuotas),
    tasa: porcentajeTxt(c.tasa_bp),
    gracia: String(c.dias_gracia),
    mora: c.mora_activa,
    moraTasa: c.mora_tasa_bp != null ? porcentajeTxt(c.mora_tasa_bp) : '',
    domingos: c.excluir_domingos,
    festivos: c.excluir_festivos,
  };
}

export function resumenCondiciones(c: Condiciones): string {
  const frecuencia =
    c.frecuencia === 'cada_k_dias'
      ? `cada ${c.cada_k_dias} días`
      : FRECUENCIAS.find(([v]) => v === c.frecuencia)![1].toLowerCase();
  const cuotas = c.num_cuotas === 1 ? '1 cuota' : `${c.num_cuotas} cuotas`;
  return `${cuotas} · ${frecuencia} · tasa ${porcentajeTxt(c.tasa_bp)}\u00a0%`;
}

/** Plan de cuotas del motor. Devuelve el motivo si esas cifras no se pueden calcular. */
export function planDe(
  c: Condiciones,
  capital: number,
  fechaInicio: string,
): { plan: Plan; error: null } | { plan: null; error: string } {
  if (!Number.isSafeInteger(capital) || capital <= 0) {
    return { plan: null, error: 'Escribe cuánto vas a prestar.' };
  }
  try {
    return {
      plan: generarPlan({
        capital,
        fechaInicio,
        modalidad: c.modalidad,
        frecuencia: c.frecuencia,
        cadaKDias: c.cada_k_dias,
        numCuotas: c.num_cuotas,
        tasaBp: c.tasa_bp,
        excluirDomingos: c.excluir_domingos,
        excluirFestivos: c.excluir_festivos,
      }),
      error: null,
    };
  } catch {
    return {
      plan: null,
      error: 'Con esas cifras no se puede armar el plan. Revisa el valor, la tasa y las cuotas.',
    };
  }
}
