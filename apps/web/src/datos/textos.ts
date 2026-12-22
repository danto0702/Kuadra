import type { RangoAgingReporte } from './reportes';

export const ETIQUETA_AGING: Record<RangoAgingReporte, string> = {
  al_dia: 'Al día',
  '1_7': '1 a 7 días',
  '8_15': '8 a 15 días',
  '16_30': '16 a 30 días',
  mas_30: 'Más de 30 días',
};
