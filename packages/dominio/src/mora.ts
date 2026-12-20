import { diferenciaDias, type FechaISO } from './fechas';

export type RangoAging = 'al_dia' | '1_7' | '8_15' | '16_30' | 'mas_30';

export interface CuotaMora {
  vencimiento: FechaISO;
  valor: number;
  pagado: number;
}

/**
 * Días de mora = días desde el vencimiento de la cuota impaga (saldo > 0) más antigua,
 * menos los días de gracia; mínimo 0.
 */
export function diasMora(cuotas: readonly CuotaMora[], hoy: FechaISO, diasGracia = 0): number {
  let masAntigua: FechaISO | undefined;
  for (const c of cuotas) {
    if (c.valor - c.pagado > 0 && (masAntigua === undefined || c.vencimiento < masAntigua)) {
      masAntigua = c.vencimiento;
    }
  }
  if (masAntigua === undefined) return 0;
  return Math.max(0, diferenciaDias(masAntigua, hoy) - diasGracia);
}

export function rangoAging(dias: number): RangoAging {
  if (dias <= 0) return 'al_dia';
  if (dias <= 7) return '1_7';
  if (dias <= 15) return '8_15';
  if (dias <= 30) return '16_30';
  return 'mas_30';
}
