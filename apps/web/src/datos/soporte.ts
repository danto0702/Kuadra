/**
 * Acceso temporal de soporte (migración 20261223001400): formas del contrato y textos comunes.
 * Lo que la plataforma consulta con este permiso vive solo en memoria.
 */
export const DURACIONES = [
  { horas: 24, etiqueta: '1 día' },
  { horas: 72, etiqueta: '3 días' },
  { horas: 168, etiqueta: '7 días' },
] as const;

export interface Concesion {
  id: string;
  motivo: string;
  creada_en: string;
  creada_por_nombre: string | null;
  hasta: string;
  revocada: boolean;
  /** Ingresos de PascalIA, el más reciente primero. */
  ingresos: string[];
}

export interface EstadoSoporte {
  vigente: Concesion | null;
  historial: Concesion[];
}

export interface SoporteVigente {
  org_id: string;
  org_nombre: string;
  motivo: string;
  creada_en: string;
  hasta: string;
}

export interface IngresoSoporte {
  hasta: string;
  /** Hasta cuándo sirve el ingreso registrado (máximo una hora). */
  ingreso_vence: string;
}

export interface ResumenSoporte {
  rutas: Array<{ nombre: string; activa: boolean; cobrador: string | null; clientes: number }>;
  personas: Array<{ nombre: string; usuario: string; rol: string; activo: boolean }>;
  cajas_abiertas: Array<{ ruta: string; fecha: string; estado: string }>;
  por_verificar: { cantidad: number; monto: number };
}

export interface ClienteSoporte {
  id: string;
  nombre: string;
  ruta: string;
  bloqueado: boolean;
  creditos_vigentes: number;
}

export interface FichaSoporte {
  id: string;
  nombre: string;
  ruta: string;
  bloqueado: boolean;
  creditos: Array<{
    id: string;
    estado: string;
    fecha_inicio: string;
    total: number;
    saldo: number;
    cuotas: Array<{
      numero: number;
      vencimiento: string;
      valor: number;
      saldo: number;
      estado: string;
    }>;
    pagos: Array<{ monto: number; metodo: string; estado: string; fecha: string }>;
  }>;
}

export interface CajaSoporte {
  ruta: string;
  fecha: string;
  estado: string;
  base_inicial: number;
  efectivo_esperado: number | null;
  efectivo_contado: number | null;
  diferencia: number | null;
}

export interface MovimientoHistorial {
  fecha: string;
  actor: string;
  accion: string;
  tabla: string;
}

/** "23 dic, 3:05 p. m." en hora de Colombia. */
export function fechaHora(iso: string): string {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}
