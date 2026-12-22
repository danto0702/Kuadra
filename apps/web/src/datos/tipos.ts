/** Tipos de las filas locales y del contrato con el servidor (docs/CONTRATO_API.md). */

export type MetodoPago = 'efectivo' | 'digital';
export type CuentaDestino = 'negocio' | 'cobrador';
export type EstadoVerificacion = 'no_aplica' | 'por_verificar' | 'verificado' | 'rechazado';
export type TipoNovedad = 'no_encontrado' | 'local_cerrado' | 'promesa_pago' | 'viajo' | 'otro';
export type Rol = 'cobrador' | 'supervisor' | 'bodeguero' | 'admin';

export interface OrgConfig {
  ventana_anulacion_min?: number;
  qr_url?: string;
  llaves?: Array<{ tipo: string; valor: string }>;
  bancos?: string[];
  dias_gracia?: number;
  permite_crear_clientes?: boolean;
  demo?: boolean;
  /** Exige foto del comprobante al cobrar con pago digital. */
  foto_comprobante_obligatoria?: boolean;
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
}

export interface SesionCajaServidor {
  id: string;
  fecha: string;
  estado: string;
  base_inicial: number;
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
  /** Foto del recibo (WebP ≤150 KB). La subida es la fase 2 (tabla `fotos`). */
  foto?: Blob | null;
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

export type TablaServidor = 'pagos' | 'gastos' | 'novedades_cliente' | 'clientes';
export type TablaLocal = 'pagos' | 'gastos' | 'novedades' | 'clientes';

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
  perfil?: { id?: string; sesiones_revocadas_en?: string | null } | null;
  ruta: RutaResumen | Record<string, unknown>;
  org: Organizacion;
  sesion_abierta: SesionCajaServidor | null;
  clientes: Cliente[];
  creditos: Credito[];
  cuotas: Cuota[];
  plantillas: Plantilla[];
  pagos_sesion: Array<Partial<PagoLocal> & { id: string }>;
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
  blob: Blob;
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
