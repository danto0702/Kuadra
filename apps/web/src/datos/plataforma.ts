/** Panel de plataforma y "Mi plan": formas del contrato (docs/SUSCRIPCIONES.md). */
import type { Ciclo, EstadoSuscripcion, Suscripcion } from './suscripcion';

export interface Plan {
  codigo: string;
  nombre: string;
  descripcion: string;
  rutas_incluidas: number;
  precio_mensual: number;
  precio_anual: number;
  precio_ruta_adicional: number | null;
  soporte_prioritario: boolean;
  ayuda_inicial: boolean;
  recomendado: boolean;
  activo: boolean;
  orden: number;
}

export type EstadoPago = 'reportado' | 'confirmado' | 'rechazado' | 'anulado';

export interface PagoPlan {
  id: string;
  org_id: string;
  estado: EstadoPago;
  monto: number;
  medio: string;
  referencia: string;
  plan_codigo: string;
  ciclo: Ciclo;
  rutas_adicionales: number;
  reportado_en: string;
  resuelto_en: string | null;
  motivo: string | null;
  periodo_desde: string | null;
  periodo_hasta: string | null;
  credito: number;
  cambio: boolean;
  /** Solo en la lista de la plataforma. */
  org_nombre?: string;
}

export interface Precio {
  total: number;
  base: number;
  adicionales: number;
  credito: number;
  pactado: boolean;
  desde: string;
  hasta: string;
}

export interface Ajustes {
  instrucciones_pago: string;
  contacto_whatsapp: string;
  contacto_correo: string;
}

export interface Servicio {
  codigo: string;
  nombre: string;
  descripcion?: string;
  disponible: boolean;
  precio_mensual: number | null;
  estado: 'solicitado' | 'activo' | 'inactivo' | null;
}

export interface MiSuscripcion {
  suscripcion: Suscripcion;
  planes: Plan[];
  pagos: PagoPlan[];
  servicios: Servicio[];
  ajustes: Ajustes;
  precio_pactado: number | null;
  precio_pactado_hasta: string | null;
}

export interface Resumen {
  organizaciones: Record<EstadoSuscripcion, number>;
  solicitudes_nuevas: number;
  pagos_por_confirmar: number;
  /** Puede faltar si el servidor aún no tiene el pago en línea. */
  en_linea_por_revisar?: number;
  vencen_7_dias: number;
  ingreso_mes: number;
  mensual_recurrente: number;
}

export interface FilaEmpresa {
  suscripcion: Suscripcion;
  nombre: string;
  creada_en: string;
  admin_nombre: string | null;
  admin_correo: string | null;
  usuarios: number;
  ultima_actividad: string | null;
}

export interface Evento {
  id: number;
  accion: string;
  creado_en: string;
  datos: Record<string, unknown>;
}

export interface DetalleEmpresa extends FilaEmpresa {
  pagos: PagoPlan[];
  servicios: Servicio[];
  eventos: Evento[];
  precio_pactado: number | null;
  precio_pactado_hasta: string | null;
}

export interface Solicitud {
  id: string;
  creada_en: string;
  persona: string;
  empresa: string;
  correo: string;
  telefono: string;
  rutas_estimadas: number | null;
  plan_interes: string | null;
  estado: 'nueva' | 'enlace_enviado' | 'activada' | 'descartada';
  motivo: string | null;
  cuenta: 'ninguna' | 'confirmada' | 'sin_confirmar';
}

export interface Enlace {
  token: string;
  vence: string;
  correo: string;
}

export type AccionEnlace =
  { accion: 'enlace'; solicitud_id: string } | { accion: 'enlace_clave'; org_id: string };

/** Sesión propia del panel: no depende de organización, ruta ni perfil de Kuadra. */
export interface ApiPlataforma {
  entrar(correo: string, contrasena: string): Promise<void>;
  esAdmin(): Promise<boolean>;
  rpc<T = unknown>(nombre: string, args?: Record<string, unknown>): Promise<T>;
  /** Acciones de `kuadra-registro` que generan un enlace de un solo uso. */
  enlace(accion: AccionEnlace): Promise<Enlace>;
  salir(): Promise<void>;
}

/** El token viaja en el fragmento: no llega a los registros del servidor. */
export function urlEnlace(origen: string, accion: AccionEnlace['accion'], token: string): string {
  return `${origen}/${accion === 'enlace' ? 'activar' : 'clave'}#t=${encodeURIComponent(token)}`;
}

/** "Equivale a cerca de $ X por ruta a la semana" (dato secundario, en enteros). */
export function porRutaALaSemana(precioMensual: number, rutas: number): number {
  return Math.round((precioMensual * 12) / 52 / Math.max(1, rutas));
}
