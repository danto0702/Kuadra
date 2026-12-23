/**
 * Acceso de soporte en memoria (datos ficticios), con las mismas reglas del servidor: lo comparten
 * la configuración de la empresa y el panel de plataforma de la demostración.
 */
import { ErrorApi } from './api';
import { DURACIONES } from './soporte';
import type {
  CajaSoporte,
  ClienteSoporte,
  Concesion,
  EstadoSoporte,
  FichaSoporte,
  IngresoSoporte,
  MovimientoHistorial,
  ResumenSoporte,
  SoporteVigente,
} from './soporte';

export interface DatosSoporteDemo {
  rutas: Array<{ id: string; nombre: string; activa: boolean; cobrador: string | null }>;
  personas: ResumenSoporte['personas'];
  clientes: Array<{
    id: string;
    ruta_id: string;
    nombre: string;
    apodo: string | null;
    bloqueado: boolean;
  }>;
  creditos: Array<{ id: string; cliente_id: string; estado: string; fecha_inicio: string }>;
  cuotas: Array<{
    credito_id: string;
    numero: number;
    vencimiento: string;
    valor: number;
    pagado: number;
  }>;
  pagos: Array<{
    credito_id: string;
    monto: number;
    metodo: string;
    estado: string;
    fecha: string;
  }>;
  cajas: Array<CajaSoporte>;
}

export interface ContextoSoporteDemo {
  orgId: string;
  orgNombre: string;
  ahora(): number;
  datos(): DatosSoporteDemo;
}

interface ConcesionDemo extends Omit<Concesion, 'ingresos'> {
  ingresos: string[];
  ingresoEn: number | null;
}

const HORA = 3_600_000;
const sinPermiso = (mensaje: string) => new ErrorApi(403, mensaje, '42501');
const plano = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

export class SoporteDemo {
  private readonly concesiones: ConcesionDemo[] = [];
  private readonly movimientos: MovimientoHistorial[] = [];
  private contador = 0;

  constructor(private readonly ctx: ContextoSoporteDemo) {}

  private iso(ms = this.ctx.ahora()): string {
    return new Date(ms).toISOString();
  }

  private anotar(actor: string, accion: string): void {
    this.movimientos.unshift({
      fecha: this.iso(),
      actor,
      accion,
      tabla: 'concesiones_soporte',
    });
  }

  private vigente(orgId: unknown): ConcesionDemo | undefined {
    if (orgId !== this.ctx.orgId) return undefined;
    return this.concesiones.find((c) => Date.parse(c.hasta) > this.ctx.ahora());
  }

  private publica({ ingresoEn: _, ...c }: ConcesionDemo): Concesion {
    void _;
    return { ...c, ingresos: c.ingresos.slice(0, 50) };
  }

  // ----------------------------------------------------------------- empresa
  estado(orgId: string): EstadoSoporte {
    if (orgId !== this.ctx.orgId) throw sinPermiso('Sin permiso');
    const v = this.vigente(orgId);
    return {
      vigente: v ? this.publica(v) : null,
      historial: this.concesiones.slice(0, 20).map((c) => this.publica(c)),
    };
  }

  autorizar(orgId: string, motivo: string, horas: number, quien: string): void {
    if (orgId !== this.ctx.orgId) throw sinPermiso('Sin permiso');
    const texto = motivo.trim();
    if (texto.length < 5 || texto.length > 300) {
      throw new ErrorApi(400, 'Escribe el motivo (entre 5 y 300 caracteres)', '22023');
    }
    if (!DURACIONES.some((d) => d.horas === horas)) {
      throw new ErrorApi(400, 'La duración debe ser de 1, 3 o 7 días', '22023');
    }
    if (this.vigente(orgId)) {
      throw new ErrorApi(
        409,
        'Ya hay un acceso de soporte vigente. Quítalo antes de autorizar otro',
        '55000',
      );
    }
    this.contador += 1;
    this.concesiones.unshift({
      id: `soporte-demo-${this.contador}`,
      motivo: texto,
      creada_en: this.iso(),
      creada_por_nombre: quien,
      hasta: this.iso(this.ctx.ahora() + horas * HORA),
      revocada: false,
      ingresos: [],
      ingresoEn: null,
    });
    this.anotar(quien, 'insert');
  }

  revocar(id: string, quien: string): void {
    const c = this.concesiones.find((x) => x.id === id);
    if (!c) throw sinPermiso('Concesion no encontrada o sin permiso');
    c.hasta = this.iso(Math.min(Date.parse(c.hasta), this.ctx.ahora()));
    c.revocada = true;
    this.anotar(quien, 'revocar_soporte');
  }

  // -------------------------------------------------------------- plataforma
  /** RPC del panel. `undefined` = no es una función de soporte. */
  rpcPlataforma(nombre: string, args: Record<string, unknown>): { valor: unknown } | undefined {
    if (nombre === 'plataforma_soporte') {
      const c = this.vigente(this.ctx.orgId);
      const filas: SoporteVigente[] =
        c && (args.p_org_id == null || args.p_org_id === this.ctx.orgId)
          ? [
              {
                org_id: this.ctx.orgId,
                org_nombre: this.ctx.orgNombre,
                motivo: c.motivo,
                creada_en: c.creada_en,
                hasta: c.hasta,
              },
            ]
          : [];
      return { valor: filas };
    }
    if (nombre === 'soporte_entrar') return { valor: this.entrar(args.p_org_id) };
    if (nombre === 'soporte_ver') return { valor: this.ver(args) };
    return undefined;
  }

  private ingresoVigente(c: ConcesionDemo): boolean {
    return c.ingresoEn !== null && c.ingresoEn > this.ctx.ahora() - HORA;
  }

  private entrar(orgId: unknown): IngresoSoporte {
    const c = this.vigente(orgId);
    if (!c) throw sinPermiso('La empresa no ha autorizado el acceso o ya venció');
    if (!this.ingresoVigente(c)) {
      c.ingresoEn = this.ctx.ahora();
      c.ingresos.unshift(this.iso());
      this.anotar('PascalIA', 'soporte_ingreso');
    }
    return {
      hasta: c.hasta,
      ingreso_vence: this.iso(Math.min(c.ingresoEn! + HORA, Date.parse(c.hasta))),
    };
  }

  private ver(args: Record<string, unknown>): unknown {
    const c = this.vigente(args.p_org_id);
    if (!c || !this.ingresoVigente(c)) {
      throw sinPermiso('El acceso de soporte no está activo o ya venció. Vuelve a entrar');
    }
    const d = this.ctx.datos();
    const rutaDe = (id: string) => d.rutas.find((r) => r.id === id)?.nombre ?? 'Ruta';
    const vigentes = (clienteId: string) =>
      d.creditos.filter((x) => x.cliente_id === clienteId && x.estado === 'activo').length;
    switch (args.p_vista) {
      case 'resumen': {
        const porVerificar = d.pagos.filter((p) => p.estado === 'por_verificar');
        const resumen: ResumenSoporte = {
          rutas: d.rutas.map((r) => ({
            nombre: r.nombre,
            activa: r.activa,
            cobrador: r.cobrador,
            clientes: d.clientes.filter((x) => x.ruta_id === r.id).length,
          })),
          personas: d.personas,
          cajas_abiertas: d.cajas
            .filter((x) => x.estado !== 'cerrada')
            .map(({ ruta, fecha, estado }) => ({ ruta, fecha, estado })),
          por_verificar: {
            cantidad: porVerificar.length,
            monto: porVerificar.reduce((s, p) => s + p.monto, 0),
          },
        };
        return resumen;
      }
      case 'clientes': {
        const q = plano(String(args.p_busqueda ?? '').trim());
        if (q.length < 2) throw new ErrorApi(400, 'Escribe al menos 2 letras para buscar', '22023');
        return d.clientes
          .filter((x) => plano(x.nombre).includes(q) || plano(x.apodo ?? '').includes(q))
          .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
          .slice(0, 50)
          .map((x): ClienteSoporte => ({
            id: x.id,
            nombre: x.nombre,
            ruta: rutaDe(x.ruta_id),
            bloqueado: x.bloqueado,
            creditos_vigentes: vigentes(x.id),
          }));
      }
      case 'cliente': {
        const x = d.clientes.find((y) => y.id === args.p_id);
        if (!x) throw new ErrorApi(400, 'Cliente no encontrado', '22023');
        const ficha: FichaSoporte = {
          id: x.id,
          nombre: x.nombre,
          ruta: rutaDe(x.ruta_id),
          bloqueado: x.bloqueado,
          creditos: d.creditos
            .filter((cr) => cr.cliente_id === x.id)
            .map((cr) => {
              const cuotas = d.cuotas
                .filter((q) => q.credito_id === cr.id)
                .sort((a, b) => a.numero - b.numero);
              return {
                id: cr.id,
                estado: cr.estado,
                fecha_inicio: cr.fecha_inicio,
                total: cuotas.reduce((s, q) => s + q.valor, 0),
                saldo: cuotas.reduce((s, q) => s + q.valor - q.pagado, 0),
                cuotas: cuotas.map((q) => ({
                  numero: q.numero,
                  vencimiento: q.vencimiento,
                  valor: q.valor,
                  saldo: q.valor - q.pagado,
                  estado: q.pagado >= q.valor ? 'pagada' : q.pagado > 0 ? 'parcial' : 'pendiente',
                })),
                pagos: d.pagos
                  .filter((p) => p.credito_id === cr.id)
                  .sort((a, b) => b.fecha.localeCompare(a.fecha))
                  .map(({ monto, metodo, estado, fecha }) => ({ monto, metodo, estado, fecha })),
              };
            }),
        };
        return ficha;
      }
      case 'cajas':
        return [...d.cajas].sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 30);
      case 'historial':
        return this.movimientos.slice(0, 100);
      default:
        throw new ErrorApi(400, 'Vista no válida', '22023');
    }
  }
}
