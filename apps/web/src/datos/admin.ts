/**
 * Configuración de la empresa: lo que el administrador lee y cambia en el servidor.
 * Todo requiere conexión (no pasa por la cola offline). Los permisos los impone la base (RLS).
 */
import type { OrgConfig, Rol } from './tipos';
import type { Condiciones } from './plantillas';
import type { EstadoSoporte } from './soporte';

export interface RutaAdmin {
  id: string;
  nombre: string;
  cobrador_id: string | null;
  activa: boolean;
}

export interface Persona {
  perfil_id: string;
  usuario: string;
  nombre: string;
  telefono: string | null;
  rol: Rol;
  activo: boolean;
  tope_gasto_diario: number | null;
  tope_credito: number | null;
}

export interface PlantillaAdmin extends Omit<Condiciones, 'cada_k_dias' | 'mora_tasa_bp'> {
  id: string;
  org_id: string;
  nombre: string;
  activa: boolean;
  cada_k_dias: number | null;
  mora_tasa_bp: number | null;
}

export interface DatosConfig {
  org: { nombre: string; config: OrgConfig };
  rutas: RutaAdmin[];
  supervisores: Array<{ ruta_id: string; perfil_id: string }>;
  personas: Persona[];
  plantillas: PlantillaAdmin[];
}

/** Qué pasos de la puesta en marcha ya están hechos, según el servidor. */
export interface EstadoInicio {
  ruta: boolean;
  cobrador: boolean;
  plantilla: boolean;
  cliente: boolean;
  credito: boolean;
  caja: boolean;
}

export interface UsoRuta {
  clientes: number;
  creditosActivos: number;
  cajaAbierta: boolean;
}

/** Cuerpo de la función `kuadra-usuarios`. El PIN viaja una vez y nunca se guarda. */
export type AccionUsuarios =
  | {
      accion: 'crear';
      org_id: string;
      usuario: string;
      nombre: string;
      telefono?: string;
      rol: Rol;
      pin: string;
    }
  | { accion: 'cambiar_pin'; org_id: string; perfil_id: string; pin: string }
  | { accion: 'cambiar_pin'; pin_actual: string; pin: string }
  | { accion: 'cerrar_sesiones'; org_id: string; perfil_id: string };

export interface CambiosMembresia {
  rol?: Rol;
  activo?: boolean;
  tope_gasto_diario?: number | null;
  tope_credito?: number | null;
}

export interface CambiosCliente {
  ruta_id?: string;
  nombre?: string;
  apodo?: string | null;
  documento?: string | null;
  telefono?: string | null;
  telefono_2?: string | null;
  direccion?: string | null;
  cupo?: number;
  bloqueado?: boolean;
  motivo_bloqueo?: string | null;
}

export interface ApiAdmin {
  leer(orgId: string): Promise<DatosConfig>;
  estadoInicio(orgId: string): Promise<EstadoInicio>;
  usoRuta(rutaId: string): Promise<UsoRuta>;
  /** Idempotente por id. */
  crearRuta(ruta: {
    id: string;
    org_id: string;
    nombre: string;
    cobrador_id: string | null;
  }): Promise<void>;
  actualizarRuta(
    id: string,
    cambios: { nombre?: string; cobrador_id?: string | null; activa?: boolean },
  ): Promise<void>;
  agregarSupervisor(orgId: string, rutaId: string, perfilId: string): Promise<void>;
  quitarSupervisor(rutaId: string, perfilId: string): Promise<void>;
  /** `existente`: el usuario ya tenía cuenta; conserva su nombre y su PIN. */
  usuarios(accion: AccionUsuarios): Promise<{ perfil_id?: string; existente?: boolean }>;
  actualizarMembresia(orgId: string, perfilId: string, cambios: CambiosMembresia): Promise<void>;
  crearPlantilla(plantilla: PlantillaAdmin): Promise<void>;
  actualizarPlantilla(
    id: string,
    cambios: Partial<Omit<PlantillaAdmin, 'id' | 'org_id'>>,
  ): Promise<void>;
  actualizarOrg(orgId: string, cambios: { nombre: string; config: OrgConfig }): Promise<void>;
  actualizarCliente(id: string, cambios: CambiosCliente): Promise<void>;
  /** Acceso temporal de soporte (solo administradores). */
  leerSoporte(orgId: string): Promise<EstadoSoporte>;
  autorizarSoporte(orgId: string, motivo: string, horas: number): Promise<void>;
  quitarSoporte(concesionId: string): Promise<void>;
}
