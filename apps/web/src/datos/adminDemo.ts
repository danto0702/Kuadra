/**
 * Configuración de la empresa en memoria (datos ficticios), con los mismos permisos y errores del
 * servidor: políticas RLS de la migración 200, restricciones de las tablas y `kuadra-usuarios`.
 */
import { ErrorApi } from './api';
import type {
  AccionUsuarios,
  ApiAdmin,
  CambiosCliente,
  CambiosMembresia,
  DatosConfig,
  EstadoInicio,
  Persona,
  PlantillaAdmin,
  RutaAdmin,
  UsoRuta,
} from './admin';
import type { CajaDemo } from './cajaDemo';
import { RE_PIN, RE_TELEFONO, RE_USUARIO } from './personas';
import type { EstadoSoporte } from './soporte';
import type { SoporteDemo } from './soporteDemo';
import type { Cliente, Credito, Organizacion, Rol } from './tipos';

export interface RutaDemoAdmin extends RutaAdmin {
  /** Ruta de relleno del panel de cajas: no aparece en el selector. */
  soloPanel?: boolean;
}

export interface ContextoAdminDemo {
  pasar(): Promise<void>;
  rol(): Rol;
  perfilId: string;
  org: Organizacion;
  caja: CajaDemo;
  soporte: SoporteDemo;
  clientes: Cliente[];
  creditos: Array<Credito & { estado?: string }>;
  /** Reglas del plan: KU402 en solo lectura, KU403 al pasar el límite de rutas. */
  /** Cambio del PIN propio en el «servidor»: comprueba el actual y cierra las sesiones. */
  cambiarPinPropio(actual: string, nuevo: string): void;
  exigirVigente(): void;
  exigirCupoRuta(): void;
}

const prohibido = (m = 'No tienes permiso para esta accion.') => new ErrorApi(403, m, 'prohibido');
const rls = () => new ErrorApi(403, 'new row violates row-level security policy', '42501');
const revisado = (m: string) => new ErrorApi(409, m, '23514');

export class AdminDemo implements ApiAdmin {
  readonly rutas: RutaDemoAdmin[] = [];
  readonly supervisores: Array<{ ruta_id: string; perfil_id: string }> = [];
  readonly personas: Persona[] = [];
  readonly plantillas: PlantillaAdmin[] = [];
  /** Acciones de usuarios recibidas, SIN el PIN. */
  readonly accionesUsuarios: Array<{ accion: string; perfil_id?: string }> = [];
  private contador = 0;

  constructor(private readonly ctx: ContextoAdminDemo) {}

  private soloAdmin(): void {
    if (this.ctx.rol() !== 'admin') throw rls();
  }

  private quien(): string {
    return this.personas.find((p) => p.perfil_id === this.ctx.perfilId)?.nombre ?? 'Administrador';
  }

  async leerSoporte(orgId: string): Promise<EstadoSoporte> {
    await this.ctx.pasar();
    this.soloAdmin();
    return structuredClone(this.ctx.soporte.estado(orgId));
  }

  async autorizarSoporte(orgId: string, motivo: string, horas: number): Promise<void> {
    await this.ctx.pasar();
    this.soloAdmin();
    this.ctx.soporte.autorizar(orgId, motivo, horas, this.quien());
  }

  async quitarSoporte(concesionId: string): Promise<void> {
    await this.ctx.pasar();
    this.soloAdmin();
    this.ctx.soporte.revocar(concesionId, this.quien());
  }

  agregarRuta(r: RutaDemoAdmin): void {
    this.rutas.push({ ...r });
    this.reflejar(r.id);
  }

  /** El panel de cajas y los reportes leen las rutas de la caja. */
  private reflejar(rutaId: string): void {
    const r = this.rutas.find((x) => x.id === rutaId)!;
    const p = this.personas.find((x) => x.perfil_id === r.cobrador_id);
    const fila = {
      id: r.id,
      nombre: r.nombre,
      activa: r.activa,
      cobrador: r.cobrador_id ? { id: r.cobrador_id, nombre: p?.nombre ?? 'Cobrador' } : null,
    };
    const rutas = this.ctx.caja.rutas;
    const i = rutas.findIndex((x) => x.id === rutaId);
    if (i < 0) rutas.push(fila);
    else rutas[i] = fila;
  }

  async leer(): Promise<DatosConfig> {
    await this.ctx.pasar();
    if (this.ctx.rol() !== 'admin' && this.ctx.rol() !== 'supervisor') throw rls();
    return structuredClone({
      org: { nombre: this.ctx.org.nombre, config: this.ctx.org.config },
      rutas: this.rutas
        .map(({ id, nombre, cobrador_id, activa }) => ({ id, nombre, cobrador_id, activa }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      supervisores: this.supervisores,
      personas: [...this.personas].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      plantillas: [...this.plantillas].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
    });
  }

  async estadoInicio(): Promise<EstadoInicio> {
    await this.ctx.pasar();
    const activas = this.rutas.filter((r) => r.activa);
    return {
      ruta: activas.length > 0,
      cobrador: activas.some((r) => r.cobrador_id !== null),
      plantilla: this.plantillas.some((p) => p.activa),
      cliente: this.ctx.clientes.length > 0,
      credito: this.ctx.creditos.length > 0,
      caja: this.ctx.caja.sesiones.length > 0,
    };
  }

  async usoRuta(rutaId: string): Promise<UsoRuta> {
    await this.ctx.pasar();
    return {
      clientes: this.ctx.clientes.filter((c) => c.ruta_id === rutaId).length,
      creditosActivos: this.ctx.creditos.filter(
        (c) => c.ruta_id === rutaId && (c.estado ?? 'activo') === 'activo',
      ).length,
      cajaAbierta: this.ctx.caja.sesiones.some(
        (s) => s.ruta_id === rutaId && s.estado !== 'cerrada',
      ),
    };
  }

  private validarCobrador(perfilId: string | null | undefined): void {
    if (perfilId && !this.personas.some((p) => p.perfil_id === perfilId)) {
      throw new ErrorApi(409, 'violates foreign key constraint "rutas_cobrador_fk"', '23503');
    }
  }

  async crearRuta(ruta: Parameters<ApiAdmin['crearRuta']>[0]): Promise<void> {
    await this.ctx.pasar();
    this.soloAdmin();
    if (this.rutas.some((r) => r.id === ruta.id)) return;
    if (!ruta.nombre.trim()) throw revisado('violates check constraint "rutas_nombre_check"');
    this.validarCobrador(ruta.cobrador_id);
    this.ctx.exigirVigente();
    this.ctx.exigirCupoRuta();
    const { id, nombre, cobrador_id } = ruta;
    this.agregarRuta({ id, nombre, cobrador_id, activa: true });
  }

  async actualizarRuta(id: string, cambios: Parameters<ApiAdmin['actualizarRuta']>[1]) {
    await this.ctx.pasar();
    this.soloAdmin();
    const r = this.rutas.find((x) => x.id === id);
    if (!r) throw rls();
    this.validarCobrador(cambios.cobrador_id);
    // En solo lectura una ruta solo se puede desactivar.
    if (!(cambios.activa === false && Object.keys(cambios).length === 1)) this.ctx.exigirVigente();
    if (cambios.activa && !r.activa) this.ctx.exigirCupoRuta();
    Object.assign(r, cambios);
    this.reflejar(id);
  }

  async agregarSupervisor(_org: string, rutaId: string, perfilId: string): Promise<void> {
    await this.ctx.pasar();
    this.soloAdmin();
    this.ctx.exigirVigente();
    const p = this.personas.find((x) => x.perfil_id === perfilId);
    if (!p || p.rol !== 'supervisor' || !p.activo) throw rls();
    if (!this.supervisores.some((s) => s.ruta_id === rutaId && s.perfil_id === perfilId)) {
      this.supervisores.push({ ruta_id: rutaId, perfil_id: perfilId });
    }
  }

  async quitarSupervisor(rutaId: string, perfilId: string): Promise<void> {
    await this.ctx.pasar();
    this.soloAdmin();
    const i = this.supervisores.findIndex((s) => s.ruta_id === rutaId && s.perfil_id === perfilId);
    if (i >= 0) this.supervisores.splice(i, 1);
  }

  async usuarios(a: AccionUsuarios): Promise<{ perfil_id?: string; existente?: boolean }> {
    await this.ctx.pasar();
    const invalido = (m: string) => new ErrorApi(400, m, 'solicitud_invalida');
    if ('pin' in a && !RE_PIN.test(a.pin)) {
      throw invalido('El PIN debe tener exactamente 6 digitos.');
    }
    if (a.accion === 'cambiar_pin' && 'pin_actual' in a) {
      this.ctx.cambiarPinPropio(a.pin_actual, a.pin);
      this.accionesUsuarios.push({ accion: 'cambiar_pin_propio' });
      return {};
    }
    if (this.ctx.rol() !== 'admin') throw prohibido();
    if (a.accion === 'crear') {
      try {
        this.ctx.exigirVigente();
      } catch {
        throw new ErrorApi(402, 'La suscripcion vencio', 'suscripcion_vencida');
      }
      const usuario = a.usuario.trim().toLowerCase();
      if (!RE_USUARIO.test(usuario)) {
        throw invalido(
          'El usuario debe tener 3 a 32 caracteres: a-z, 0-9, punto, guion o guion bajo.',
        );
      }
      const nombre = a.nombre.trim();
      if (nombre.length < 2 || nombre.length > 120) {
        throw invalido('El nombre debe tener entre 2 y 120 caracteres.');
      }
      if (a.telefono !== undefined && !RE_TELEFONO.test(a.telefono.trim())) {
        throw invalido('Telefono invalido.');
      }
      if (this.personas.some((p) => p.usuario === usuario)) {
        throw new ErrorApi(409, 'La persona ya es miembro de la organizacion.', 'ya_miembro');
      }
      this.contador += 1;
      const perfil_id = `0000a0f2-0000-4000-8000-${String(this.contador).padStart(12, '0')}`;
      this.personas.push({
        perfil_id,
        usuario,
        nombre,
        telefono: a.telefono?.trim() ?? null,
        rol: a.rol,
        activo: true,
        tope_gasto_diario: null,
        tope_credito: null,
      });
      this.accionesUsuarios.push({ accion: 'crear', perfil_id });
      // Este usuario ficticio "ya tenía cuenta": conserva su nombre y su PIN.
      return { perfil_id, existente: usuario === 'pedro.existente' };
    }
    const perfilId = (a as { perfil_id: string }).perfil_id;
    const objetivo = this.personas.find((p) => p.perfil_id === perfilId);
    if (!objetivo) {
      throw new ErrorApi(404, 'La persona no es miembro de la organizacion.', 'no_encontrado');
    }
    if (objetivo.rol === 'admin' && perfilId !== this.ctx.perfilId) {
      throw prohibido('No puedes modificar a otro administrador.');
    }
    if (a.accion === 'cambiar_pin' && perfilId === this.ctx.perfilId) {
      throw invalido('Para cambiar tu propio PIN indica pin_actual.');
    }
    this.accionesUsuarios.push({ accion: a.accion, perfil_id: perfilId });
    return {};
  }

  async actualizarMembresia(_org: string, perfilId: string, cambios: CambiosMembresia) {
    await this.ctx.pasar();
    this.soloAdmin();
    const p = this.personas.find((x) => x.perfil_id === perfilId);
    if (!p) throw rls();
    for (const v of [cambios.tope_gasto_diario, cambios.tope_credito]) {
      if (v != null && (!Number.isInteger(v) || v < 0)) {
        throw revisado('violates check constraint "membresias_tope_check"');
      }
    }
    Object.assign(p, cambios);
  }

  private validarPlantilla(p: PlantillaAdmin): void {
    if (this.plantillas.some((x) => x.id !== p.id && x.nombre === p.nombre)) {
      throw new ErrorApi(409, 'duplicate key "plantillas_org_nombre_uq"', '23505');
    }
    if (!p.nombre.trim() || p.num_cuotas <= 0 || p.tasa_bp < 0 || p.dias_gracia < 0) {
      throw revisado('violates check constraint');
    }
    if ((p.frecuencia === 'cada_k_dias') !== (p.cada_k_dias != null)) {
      throw revisado('violates check constraint "plantillas_k_dias_chk"');
    }
    if (p.mora_activa && p.mora_tasa_bp == null) {
      throw revisado('violates check constraint "plantillas_mora_chk"');
    }
  }

  async crearPlantilla(p: PlantillaAdmin): Promise<void> {
    await this.ctx.pasar();
    this.ctx.exigirVigente();
    this.soloAdmin();
    if (this.plantillas.some((x) => x.id === p.id)) return;
    this.validarPlantilla(p);
    this.plantillas.push(structuredClone(p));
  }

  async actualizarPlantilla(id: string, cambios: Parameters<ApiAdmin['actualizarPlantilla']>[1]) {
    await this.ctx.pasar();
    this.ctx.exigirVigente();
    this.soloAdmin();
    const actual = this.plantillas.find((x) => x.id === id);
    if (!actual) throw rls();
    this.validarPlantilla({ ...actual, ...cambios });
    Object.assign(actual, cambios);
  }

  async actualizarOrg(_org: string, cambios: Parameters<ApiAdmin['actualizarOrg']>[1]) {
    await this.ctx.pasar();
    this.soloAdmin();
    if (!cambios.nombre.trim()) throw revisado('violates check constraint');
    this.ctx.org.nombre = cambios.nombre;
    this.ctx.org.config = structuredClone(cambios.config);
  }

  async actualizarCliente(id: string, cambios: CambiosCliente): Promise<void> {
    await this.ctx.pasar();
    this.ctx.exigirVigente();
    const rol = this.ctx.rol();
    const c = this.ctx.clientes.find((x) => x.id === id);
    if ((rol !== 'admin' && rol !== 'supervisor') || !c) throw rls();
    if (cambios.ruta_id && !this.rutas.some((r) => r.id === cambios.ruta_id)) throw rls();
    const nuevo = { ...c, ...cambios };
    if (!nuevo.nombre.trim()) throw revisado('violates check constraint "clientes_nombre_check"');
    if ((nuevo.cupo ?? 0) < 0) throw revisado('violates check constraint "clientes_cupo_check"');
    if (nuevo.bloqueado && !nuevo.motivo_bloqueo?.trim()) {
      throw revisado('violates check constraint "clientes_bloqueo_motivo_chk"');
    }
    Object.assign(c, cambios);
  }
}
