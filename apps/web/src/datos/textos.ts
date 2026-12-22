import type { EstadoPago } from './plataforma';
import type { RangoAgingReporte } from './reportes';
import type { EstadoSuscripcion } from './suscripcion';

export const ETIQUETA_AGING: Record<RangoAgingReporte, string> = {
  al_dia: 'Al día',
  '1_7': '1 a 7 días',
  '8_15': '8 a 15 días',
  '16_30': '16 a 30 días',
  mas_30: 'Más de 30 días',
};

export const ETIQUETA_ESTADO: Record<EstadoSuscripcion, string> = {
  prueba: 'En prueba',
  activa: 'Activa',
  gracia: 'En plazo de gracia',
  solo_lectura: 'Solo lectura',
  suspendida: 'Suspendida',
};

export const ETIQUETA_PAGO: Record<EstadoPago, string> = {
  reportado: 'Por confirmar',
  confirmado: 'Confirmado',
  rechazado: 'Rechazado',
  anulado: 'Anulado',
};
