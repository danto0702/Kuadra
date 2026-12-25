/** Tipos de las filas locales y del contrato con el servidor (docs/CONTRATO_API.md). */
import type { Suscripcion } from './suscripcion';

export type MetodoPago = 'efectivo' | 'digital';
export type CuentaDestino = 'negocio' | 'cobrador';
export type EstadoVerificacion = 'no_aplica' | 'por_verificar' | 'verificado' | 'rechazado';
export type TipoNovedad = 'no_encontrado' | 'local_cerrado' | 'promesa_pago' | 'viajo' | 'otro';
export type Rol = 'cobrador' | 'supervisor' | 'bodeguero' | 'admin';

export interface OrgConfig {
  ventana_anulacion_min?: number;
  /** Contenido del QR de pago del negocio (texto): se dibuja en el teléfono, sin señal. */
  qr_contenido?: string;
  /** Imagen de respaldo si no hay `qr_contenido`. */
  qr_url?: string;
  llaves?: Array<{ tipo: string; valor: string }>;
  bancos?: string[];
  dias_gracia?: number;
  permite_crear_clientes?: boolean;
  demo?: boolean;
  /** Exige foto del comprobante al cobrar con pago digital. */
  foto_comprobante_obligatoria?: boolean;
  cobrador_crea_creditos?: boolean;
  tope_gasto_diario?: number;
  arqueo_ciego?: boolean;
  /** Meta de minutos por visita (1–240); la de una ruta manda sobre la de la empresa. */
  minutos_por_visita?: number;
  minutos_por_visita_rutas?: Record<string, number>;
  [clave: string]: unknown;
}

export interface Organizacion {
  id: string;
  nombre: string;
  config: OrgConfig;
  zona_horaria: string;
}

export interface RutaResumen {
  id: string;
  nombre: string;
  cobrador_id: string | null;
}

export interface ContextoOrg {
  org_id: string;
  org_nombre: string;
  rol: Rol;
  config: OrgConfig;
  rutas: RutaResumen[];
  /** Falta si el servidor es anterior a las suscripciones. */
  suscripcion?: Suscripcion | null;
}

export interface SesionCajaServidor {
  id: string;
  fecha: string;
  estado: string;
  base_inicial: number;
  cobrador_id?: string;
  arqueo_ciego?: boolean;
  efectivo_declarado?: number | null;
  precierre_en?: string | null;
  /** true mientras el precierre hecho en este teléfono no haya llegado al servidor. */
  precierre_local?: boolean;
}

export interface Cliente {
  id: string;
  org_id: string;
  ruta_id: string;
  nombre: string;
  apodo: string | null;
  documento: string | null;
  telefono: string | null;
  telefono_2?: string | null;
  direccion: string | null;
  lat: number | null;
  lng: number | null;
  calificacion?: string;
  bloqueado?: boolean;
  motivo_bloqueo?: string | null;
  /** 0 = sin cupo definido. */
  cupo?: number;
  consentimiento_datos_en?: string | null;
  consentimiento_canal?: string | null;
  consentimiento_version_politica?: string | null;
}

/** Cliente tal como se guarda localmente: con campos normalizados indexados. */
export interface ClienteLocal extends Cliente {
  nombre_n: string;
  apodo_n: string;
  documento_n: string;
  /** true mientras el alta no se haya subido (o si fue creado en este teléfono). */
  local?: boolean;
}

export interface Credito {
  id: string;
  org_id?: string;
  cliente_id: string;
  ruta_id?: string;
  capital?: number;
  total?: number;
  num_cuotas?: number;
  saldo?: number;
  dias_mora?: number;
  rango_aging?: string;
  condiciones?: { dias_gracia?: number; [clave: string]: unknown };
}

/** Cuota con el estado que tiene EN EL SERVIDOR (sin pendientes locales). */
export interface Cuota {
  id: string;
  credito_id: string;
  numero: number;
  vencimiento: string;
  valor: number;
  pagado: number;
  saldo?: number;
}

export interface Plantilla {
  id: string;
  nombre?: string;
  [clave: string]: unknown;
}

export type EstadoSyncPago = 'pendiente' | 'subido' | 'rechazado';

/** Pago (una parte: efectivo o digital). Un cobro mixto genera dos con el mismo grupo_pago_id. */
export interface PagoLocal {
  id: string;
  org_id: string;
  credito_id: string;
  cliente_id: string;
  ruta_id: string;
  cobrador_id: string;
  /** null en pagos registrados desde la oficina. */
  sesion_caja_id: string | null;
  metodo: MetodoPago;
  cuenta_destino: CuentaDestino | null;
  monto: number;
  banco: string | null;
  referencia: string | null;
  grupo_pago_id: string;
  origen: 'campo' | 'oficina';
  /** Ruta del comprobante en Storage, si se tomó foto al cobrar. */
  comprobante_path?: string | null;
  motivo_rechazo?: string | null;
  estado_verificacion: EstadoVerificacion;
  client_created_at: string;
  dispositivo_id: string;
  lat: number | null;
  lng: number | null;
  anulado_en?: string | null;
  // --- solo locales ---
  /** Estado de sincronización de ESTE pago. */
  estado: EstadoSyncPago;
  /** true si su efecto ya está dentro de las cuotas descargadas (no se aplica de nuevo). */
  base_servidor: boolean;
  mensaje?: string;
  creado_ms: number;
  /** Reloj monotónico (performance.now) y arranque en que se creó: la ventana de anulación no se amplía alterando la hora. */
  mono_ms?: number;
  arranque_id?: string;
}

export interface GastoLocal {
  id: string;
  org_id: string;
  sesion_caja_id: string;
  ruta_id: string;
  cobrador_id: string;
  categoria: string;
  monto: number;
  nota: string | null;
  client_created_at: string;
  dispositivo_id: string;
  lat: number | null;
  lng: number | null;
  estado: EstadoSyncPago;
  mensaje?: string;
  /** Supera el tope del día: necesita aprobación (lo confirma el servidor). */
  requiere_aprobacion?: boolean;
  /** Foto del recibo (WebP ≤150 KB), si tiene: el archivo vive en `fotos` hasta subirse. */
  foto_recibo_path?: string | null;
  creado_ms: number;
}

export interface NovedadLocal {
  id: string;
  org_id: string;
  cliente_id: string;
  ruta_id: string;
  cobrador_id: string;
  tipo: TipoNovedad;
  fecha_promesa: string | null;
  nota: string | null;
  lat: number | null;
  lng: number | null;
  client_created_at: string;
  dispositivo_id: string;
  estado: EstadoSyncPago;
  mensaje?: string;
  creado_ms: number;
}

/**
 * Destino de un elemento de la cola. Las cuatro primeras se insertan como filas; las entregas
 * (`movimientos_caja`) y el `precierre` se envían por función del servidor.
 */
export type TablaServidor =
  | 'pagos'
  | 'gastos'
  | 'novedades_cliente'
  | 'clientes'
  | 'movimientos_caja'
  | 'precierre'
  | 'plan_ruta'
  | 'ubicacion_cliente';
export type TablaLocal = 'pagos' | 'gastos' | 'novedades' | 'clientes';

export type EstadoConfirmacion = 'confirmado' | 'por_confirmar' | 'rechazado';

/** Movimiento de caja tal como llega del servidor. */
export interface MovimientoServidor {
  id: string;
  sesion_caja_id: string;
  tipo: 'base_inicial' | 'inyeccion' | 'entrega_parcial' | 'desembolso_credito';
  monto: number;
  nota: string | null;
  estado_confirmacion: EstadoConfirmacion;
  motivo_rechazo?: string | null;
}

/** Entrega parcial registrada en este teléfono. */
export interface MovimientoLocal extends MovimientoServidor {
  client_created_at: string;
  estado: EstadoSyncPago;
  mensaje?: string;
  creado_ms: number;
}

/** Gasto de la caja abierta según el servidor (con su aprobación). */
export interface GastoServidor {
  id: string;
  sesion_caja_id: string;
  monto: number;
  requiere_aprobacion: boolean;
  aprobado_en?: string | null;
  rechazado: boolean;
}

export interface CajaCerrada {
  id: string;
  fecha: string;
  contado: number;
  esperado: number;
  diferencia: number;
}

/** Cambios del mapa: se envían al final y un rechazo no toca los registros de dinero. */
export function esDeMapa(tabla: TablaServidor): boolean {
  return tabla === 'plan_ruta' || tabla === 'ubicacion_cliente';
}

// ------------------------------------------------------------------ mapa y ruta
export interface PuntoPartida {
  nombre: string;
  lat: number;
  lng: number;
}

export interface SeleccionDia {
  fecha: string;
  incluidos: string[];
  excluidos: string[];
}

/** `rutas.plan_visitas` (docs/CONTRATO_API.md). */
export interface PlanVisitas {
  orden: string[];
  base: PuntoPartida | null;
  circuito: boolean;
  seleccion: SeleccionDia | null;
}

/** Plan guardado en el teléfono (meta `plan_ruta`). */
export interface PlanLocal {
  plan: PlanVisitas;
  actualizado_en: string | null;
}

export interface RespuestaPlan {
  guardado: boolean;
  plan: PlanVisitas | null;
  plan_actualizado_en: string | null;
}

export type EstadoOutbox = 'pendiente' | 'rechazado' | 'subido';

export interface ItemOutbox {
  seq?: number;
  /** `${tabla}:${id}`: único, hace idempotente el encolado. */
  clave: string;
  tabla: TablaServidor;
  /** Fila exactamente como se envía al servidor. */
  fila: Record<string, unknown>;
  estado: EstadoOutbox;
  intentos: number;
  proximo_intento: number;
  mensaje?: string;
  creado_ms: number;
}

export interface Meta {
  clave: string;
  valor: unknown;
}

export interface ContextoActivo {
  org_id: string;
  org_nombre: string;
  ruta_id: string;
  ruta_nombre: string;
  rol: Rol;
  perfil_id: string;
}

export interface DescargaRuta {
  generado_en: string;
  suscripcion?: Suscripcion | null;
  perfil?: { id?: string; sesiones_revocadas_en?: string | null } | null;
  ruta: RutaResumen | Record<string, unknown>;
  org: Organizacion;
  sesion_abierta: SesionCajaServidor | null;
  clientes: Cliente[];
  creditos: Credito[];
  cuotas: Cuota[];
  plantillas: Plantilla[];
  pagos_sesion: Array<Partial<PagoLocal> & { id: string }>;
  movimientos_sesion?: MovimientoServidor[];
  gastos_sesion?: GastoServidor[];
  /** Caja de hoy ya cerrada (con su resultado). */
  sesion_cerrada?: CajaCerrada | null;
  /** Tope de gasto diario que aplica a esta ruta, o null. */
  tope_gasto?: number | null;
  /** Pagos de hoy registrados desde la oficina. */
  pagos_oficina?: Array<Partial<PagoLocal> & { id: string }>;
  /** Pagos rechazados en verificación (últimos 7 días). */
  rechazos?: Rechazo[];
}

export interface Rechazo {
  id: string;
  cliente_id: string;
  credito_id: string;
  monto: number;
  banco: string | null;
  referencia: string | null;
  motivo: string;
  rechazado_en: string;
  client_created_at: string | null;
}

export interface NovedadesRuta {
  generado_en: string;
  pagos_oficina: Array<Partial<PagoLocal> & { id: string }>;
  rechazos: Rechazo[];
}

/** Foto pendiente de subir a Storage (fase 2). */
export interface FotoPendiente {
  /** <org>/pagos|gastos/<id>.webp */
  path: string;
  /** Clave en la cola del registro al que pertenece: la foto sube después de él. */
  clave: string;
  /** Contenido de la imagen (se guarda cifrado; un Blob no se puede cifrar de forma síncrona). */
  datos: Uint8Array;
  tipo: string;
  estado: 'pendiente' | 'rechazada';
  intentos: number;
  proximo_intento: number;
}

export type CodigoAlerta =
  | 'referencia_parecida'
  | 'rechazos_previos'
  | 'monto_distinto'
  | 'cuenta_cobrador'
  | 'lejos'
  | 'muchos_digitales'
  | 'caja_cerrada'
  | 'credito_no_activo'
  | 'sin_foto';

export interface ElementoBandeja {
  pago: {
    id: string;
    monto: number;
    banco: string | null;
    referencia: string | null;
    cuenta_destino: CuentaDestino;
    grupo_pago_id: string;
    client_created_at: string | null;
    synced_at: string;
    lat: number | null;
    lng: number | null;
    foto_path: string | null;
  };
  cliente: { id: string; nombre: string; apodo: string | null };
  cobrador: { id: string; nombre: string } | null;
  ruta: { id: string; nombre: string };
  cuota_esperada: number | null;
  total_pendientes: number;
  alertas: Array<{ codigo: CodigoAlerta; texto: string }>;
}

/** Decisión de verificación en espera (se puede deshacer antes de enviarla). */
export interface DecisionPendiente {
  pago_id: string;
  aprobar: boolean;
  motivo: string | null;
  reintegro?: number;
  motivo_sin_reintegro?: string;
  cliente: string;
  monto: number;
  orden: number;
  vence_ms: number;
  intentos: number;
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
}

export interface RespuestaAcceso extends Tokens {
  perfil: { id: string; usuario: string; nombre: string };
}

// ------------------------------------------------------------------ caja (servidor)
export interface TerminosCajaServidor {
  base_inicial: number;
  inyecciones: number;
  efectivo: number;
  digital_cobrador: number;
  desembolsos: number;
  gastos_aprobados: number;
  entregas_parciales: number;
}

export type Tratamiento = 'descuento_cobrador' | 'novedad_justificada' | 'sobrante';

export interface ResumenCaja {
  sesion: {
    id: string;
    ruta_id: string;
    fecha: string;
    estado: 'abierta' | 'precerrada' | 'cerrada';
    cobrador_id: string;
    ruta_nombre: string;
    cobrador_nombre: string | null;
    precierre_en: string | null;
  };
  oculto: boolean;
  declarado: number | null;
  terminos: TerminosCajaServidor | null;
  esperado: number | null;
  contado: number | null;
  diferencia: number | null;
  tratamiento: Tratamiento | null;
  nota_cierre: string | null;
  pendientes?: { gastos: number; entregas: number };
  informativos?: { digitales_por_verificar: number; digitales_monto: number };
  gastos?: Array<{
    id: string;
    categoria: string;
    monto: number;
    nota: string | null;
    foto_path: string | null;
    estado: 'pendiente' | 'aprobado' | 'rechazado';
  }>;
  movimientos?: Array<{
    id: string;
    tipo: MovimientoServidor['tipo'];
    monto: number;
    nota: string | null;
    estado: EstadoConfirmacion;
  }>;
}

export interface FilaPanel {
  ruta_id: string;
  ruta_nombre: string;
  cobrador: { id: string; nombre: string } | null;
  sesion_id: string | null;
  estado: 'abierta' | 'precerrada' | 'cerrada' | null;
  base_inicial: number | null;
  esperado: number | null;
  declarado: number | null;
  contado: number | null;
  diferencia: number | null;
  gastos_pendientes: number;
  entregas_pendientes: number;
  digitales_por_verificar: number;
  anteriores_abiertas: Array<{ sesion_id: string; fecha: string; estado: string }>;
}

export interface PanelCajas {
  fecha: string;
  rutas: FilaPanel[];
}

export interface CuentaCobrador {
  cobrador_id: string;
  nombre: string;
  saldo: number;
  movimientos: Array<{
    id: string;
    tipo: 'cargo' | 'abono';
    origen:
      | 'faltante_arqueo'
      | 'cargo_manual'
      | 'abono_cobrador'
      | 'condonacion'
      | 'reintegro_rechazo_post_cierre';
    monto: number;
    motivo: string;
    creado_en: string;
  }>;
}

/** Respuesta de `proponer_reintegro`. */
export interface PropuestaReintegro {
  aplica: boolean;
  reintegro: number;
  monto?: number;
  faltante?: number;
  justificado?: number;
  tratamiento?: Tratamiento | null;
}
