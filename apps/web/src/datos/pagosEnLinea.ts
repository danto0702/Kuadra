/** Pago en línea con Wompi: formas del contrato (docs/SUSCRIPCIONES.md, "Pago en línea"). */
import type { Ciclo } from './suscripcion';

export type EstadoEnLinea = 'creado' | 'aprobado' | 'rechazado' | 'por_revisar' | 'cerrado';

/** Cómo termina un pago simulado en la demostración. */
export type ResultadoSimulado = 'aprobado' | 'rechazado' | 'pendiente' | 'por_revisar';

export interface NuevoPagoEnLinea {
  org_id: string;
  plan: string;
  ciclo: Ciclo;
  rutas_adicionales: number;
}

export interface PagoCreado {
  url: string;
  referencia: string;
  monto: number;
}

/** La función `kuadra-pagos`. Los errores son `ErrorApi` (estado 0 = sin conexión). */
export interface ApiPagos {
  disponible(): Promise<{ disponible: boolean; pruebas: boolean }>;
  crear(datos: NuevoPagoEnLinea): Promise<PagoCreado>;
  verificar(datos: {
    org_id: string;
    referencia: string;
    id: string;
  }): Promise<{ estado: EstadoEnLinea }>;
  /** Solo en la demostración: no se sale de la app. Devuelve el id de la transacción simulada. */
  simular?(referencia: string, resultado: ResultadoSimulado): Promise<string>;
}

/** Intento de la lista "En línea por revisar" del panel. */
export interface PagoEnLineaPlataforma {
  referencia: string;
  org_id: string;
  org_nombre?: string;
  estado: EstadoEnLinea;
  monto: number;
  motivo: string | null;
  plan_codigo: string;
  ciclo: Ciclo;
  rutas_adicionales: number;
  wompi_id: string | null;
  medio: string | null;
  creado_en: string;
  nota_cierre: string | null;
  /** Transacciones aprobadas de más para la misma referencia. */
  otras_transacciones?: string[];
}

export const MINIMO_EN_LINEA = 1500;
export const ORIGEN_CHECKOUT = 'https://checkout.wompi.co/';
export const REFERENCIA_EN_LINEA = /^KUA-[0-9a-f]{32}$/i;
export const ID_TRANSACCION = /^[A-Za-z0-9_-]{1,64}$/;

const MOTIVOS: Record<string, string> = {
  ambiente: 'La transacción es de un ambiente de Wompi (pruebas o real) distinto al del pago.',
  prueba: 'Fue un pago de prueba de Wompi: no se cobra dinero ni da un periodo.',
  moneda: 'La moneda no es pesos colombianos.',
  monto: 'El valor cobrado no coincide con el valor del pago.',
  reporte_pendiente: 'La empresa tenía un pago reportado a mano por confirmar.',
  suscripcion_cambiada: 'La suscripción cambió entre el inicio del pago y la aprobación.',
  rutas: 'Las rutas activas ya no caben en el plan pagado.',
  no_aplicable: 'El pago no se pudo aplicar a la suscripción.',
  duplicado: 'Wompi aprobó una segunda transacción para la misma referencia.',
  anulada: 'Wompi anuló la transacción después de aplicarla. El periodo sigue dado.',
};

export function motivoClaro(motivo: string | null): string {
  if (!motivo) return 'No se pudo aplicar solo.';
  return MOTIVOS[motivo] ?? motivo;
}
