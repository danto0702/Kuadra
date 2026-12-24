import type { ApiAdmin } from './admin';
import type { ApiPagos } from './pagosEnLinea';
import type { ApiPlataforma } from './plataforma';
import type { ContextoOrg, DescargaRuta, RespuestaAcceso, TablaServidor, Tokens } from './tipos';

/** Error de la API. `estado` 0 = sin red; 4xx rechazo; 5xx falla del servidor. */
export class ErrorApi extends Error {
  readonly estado: number;
  readonly codigo?: string;
  readonly detalle?: unknown;
  constructor(estado: number, mensaje: string, codigo?: string, detalle?: unknown) {
    super(mensaje);
    this.name = 'ErrorApi';
    this.estado = estado;
    this.codigo = codigo;
    this.detalle = detalle;
  }
  /** Se puede reintentar más tarde (red, 5xx, 408, 429). */
  get transitorio(): boolean {
    return this.estado === 0 || this.estado >= 500 || this.estado === 408 || this.estado === 429;
  }
  get noAutorizado(): boolean {
    return this.estado === 401;
  }
}

/** Interfaz de acceso al servidor (contrato en docs/CONTRATO_API.md). */
export interface ApiKuadra {
  /** Configuración de la empresa (necesita conexión). */
  readonly admin: ApiAdmin;
  /** Panel de plataforma, con su propia sesión. */
  readonly plataforma: ApiPlataforma;
  /** Pago en línea de la suscripción (función `kuadra-pagos`). */
  readonly pagos: ApiPagos;
  /** Usuario + PIN contra kuadra-acceso. Lanza ErrorApi (401 credenciales, 423 bloqueado, 429). */
  acceso(usuario: string, pin: string): Promise<RespuestaAcceso>;
  /** Entrega a la API los tokens de una sesión ya existente (tras desbloquear con el PIN). */
  establecerSesion(tokens: Tokens): Promise<void>;
  /** Avisa cuando los tokens se renuevan para volver a cifrarlos. Devuelve la función para cancelar. */
  alCambiarTokens(cb: (t: Tokens) => void): () => void;
  /**
   * Intenta renovar el access token. Devuelve null SOLO si la sesión ya no sirve; sin red o con el
   * servidor caído (0, 429, 5xx) lanza ErrorApi.
   */
  refrescarSesion(): Promise<Tokens | null>;
  cerrarSesion(): Promise<void>;
  /**
   * ¿Cerraron las sesiones de este perfil después de `inicio`? Se pregunta sin la sesión (puede
   * estar muerta). Lanza ErrorApi si no se puede saber.
   */
  sesionRevocada(perfilId: string, inicio: string): Promise<boolean>;
  /** Dueños y administradores: correo y contraseña. Mismos errores que `acceso`. */
  accesoCorreo(correo: string, contrasena: string): Promise<RespuestaAcceso>;
  /** Sube un comprobante o recibo al bucket privado. Si ya existe, no falla. */
  subirArchivo(path: string, archivo: Blob): Promise<void>;
  /** URL temporal firmada para ver un archivo del bucket. */
  urlArchivo(path: string): Promise<string>;
  mis_contextos(): Promise<ContextoOrg[]>;
  descargar_ruta(rutaId: string): Promise<DescargaRuta>;
  /** Inserción idempotente (ON CONFLICT (id) DO NOTHING). */
  insertar(tabla: TablaServidor, filas: Array<Record<string, unknown>>): Promise<void>;
  rpc(nombre: string, args: Record<string, unknown>): Promise<unknown>;
}
