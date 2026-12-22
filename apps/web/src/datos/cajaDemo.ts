/**
 * Caja en la API simulada, con DATOS FICTICIOS: imita las funciones de la migración 800
 * (apertura, movimientos, precierre, resumen, panel, cierre y cuenta del cobrador).
 */
import { ecuacionCaja } from '@kuadra/dominio';
import type { EcuacionCaja, PagoCaja } from '@kuadra/dominio';
import { ErrorApi } from './api';
import { pesosTxt } from './formato';
import type {
  CajaCerrada,
  CuentaCobrador,
  FilaPanel,
  GastoServidor,
  MovimientoServidor,
  PanelCajas,
  PropuestaReintegro,
  ResumenCaja,
  Rol,
  SesionCajaServidor,
  Tratamiento,
} from './tipos';

type Fila = Record<string, unknown>;

export interface GastoDemo extends GastoServidor {
  categoria: string;
  nota: string | null;
  foto_recibo_path: string | null;
}

export interface MovimientoDemo extends MovimientoServidor {
  creada_en: string;
}

export interface SesionDemo {
  id: string;
  ruta_id: string;
  fecha: string;
  cobrador_id: string;
  estado: 'abierta' | 'precerrada' | 'cerrada';
  base_inicial: number;
  declarado: number | null;
  precierre_id: string | null;
  precierre_en: string | null;
  contado: number | null;
  esperado: number | null;
  diferencia: number | null;
  tratamiento: Tratamiento | null;
  nota_cierre: string | null;
  terminos: EcuacionCaja | null;
  cerrada_en: string | null;
  /** Cobros inventados de las rutas que no tienen clientes en la demostración. */
  pagosFijos: PagoCaja[];
}

export interface RutaDemo {
  id: string;
  nombre: string;
  cobrador: { id: string; nombre: string } | null;
  activa?: boolean;
}

export interface ContextoDemo {
  ahora(): number;
  hoy(): string;
  rol(): Rol;
  perfil: string;
  config(): Record<string, unknown>;
  /** Cobros de la sesión que viven en la API simulada (ruta principal). */
  pagosDe(sesionId: string): PagoCaja[];
  digitalesPorVerificar(sesionId: string): { n: number; monto: number };
}

const id = (tipo: string, n: number) => `${tipo}-0000-4000-8000-${String(n).padStart(12, '0')}`;

const prohibido = () => new ErrorApi(403, 'Sesion de caja no encontrada o sin permiso', '42501');
const invalido = (m: string) => new ErrorApi(400, m, '22023');
const estadoMalo = (m: string) => new ErrorApi(409, m, '55000');

export const MENSAJE_PRECIERRE_SERVIDOR =
  'La caja ya está en precierre: no se registran cobros, gastos ni entregas en esta jornada';

export class CajaDemo {
  readonly rutas: RutaDemo[] = [];
  readonly sesiones: SesionDemo[] = [];
  readonly gastos: GastoDemo[] = [];
  readonly movimientos: MovimientoDemo[] = [];
  readonly cuenta: Array<CuentaCobrador['movimientos'][number] & { cobrador_id: string }> = [];
  private contador = 0;

  constructor(private readonly ctx: ContextoDemo) {}

  private nuevoId(): string {
    this.contador += 1;
    return id('0000b900', this.contador);
  }

  private iso(): string {
    return new Date(this.ctx.ahora()).toISOString();
  }

  private sesion(sesionId: unknown): SesionDemo {
    const s = this.sesiones.find((x) => x.id === sesionId);
    if (!s) throw prohibido();
    return s;
  }

  private gestion(): void {
    const r = this.ctx.rol();
    if (r !== 'admin' && r !== 'supervisor') throw prohibido();
  }

  private ciego(): boolean {
    return this.ctx.config().arqueo_ciego === true;
  }

  private nombreCobrador(cobradorId: string): string {
    return this.rutas.find((r) => r.cobrador?.id === cobradorId)?.cobrador?.nombre ?? 'Cobrador';
  }

  nuevaSesion(
    sesionId: string,
    ruta: RutaDemo,
    base: number,
    extra: Partial<SesionDemo> = {},
  ): SesionDemo {
    const s: SesionDemo = {
      id: sesionId,
      ruta_id: ruta.id,
      fecha: this.ctx.hoy(),
      cobrador_id: ruta.cobrador?.id ?? '',
      estado: 'abierta',
      base_inicial: base,
      declarado: null,
      precierre_id: null,
      precierre_en: null,
      contado: null,
      esperado: null,
      diferencia: null,
      tratamiento: null,
      nota_cierre: null,
      terminos: null,
      cerrada_en: null,
      pagosFijos: [],
      ...extra,
    };
    this.sesiones.push(s);
    return s;
  }

  ecuacion(s: SesionDemo): EcuacionCaja {
    return ecuacionCaja(
      s.base_inicial,
      [...s.pagosFijos, ...this.ctx.pagosDe(s.id)],
      this.gastos
        .filter((g) => g.sesion_caja_id === s.id)
        .map((g) => ({ ...g, aprobado: !!g.aprobado_en })),
      this.movimientos.filter((m) => m.sesion_caja_id === s.id),
    );
  }

  private pendientes(s: SesionDemo) {
    return {
      gastos: this.gastos.filter(
        (g) => g.sesion_caja_id === s.id && g.requiere_aprobacion && !g.aprobado_en && !g.rechazado,
      ).length,
      entregas: this.movimientos.filter(
        (m) => m.sesion_caja_id === s.id && m.estado_confirmacion === 'por_confirmar',
      ).length,
    };
  }

  // ----------------------------------------------------------- ruta (cobrador)
  sesionAbierta(sesionId: string): SesionCajaServidor | null {
    const s = this.sesiones.find((x) => x.id === sesionId);
    if (!s || s.estado === 'cerrada') return null;
    return {
      id: s.id,
      fecha: s.fecha,
      estado: s.estado,
      base_inicial: s.base_inicial,
      cobrador_id: s.cobrador_id,
      arqueo_ciego: this.ciego(),
      efectivo_declarado: s.declarado,
      precierre_en: s.precierre_en,
    };
  }

  sesionCerrada(sesionId: string): CajaCerrada | null {
    const s = this.sesiones.find((x) => x.id === sesionId);
    if (!s || s.estado !== 'cerrada') return null;
    return {
      id: s.id,
      fecha: s.fecha,
      contado: s.contado ?? 0,
      esperado: s.esperado ?? 0,
      diferencia: s.diferencia ?? 0,
    };
  }

  tope(): number | null {
    const t = this.ctx.config().tope_gasto_diario;
    return typeof t === 'number' ? t : null;
  }

  /** Regla del precierre y del cierre para lo que sube el cobrador. */
  validarRegistro(sesionId: unknown, creado: unknown): void {
    const s = this.sesiones.find((x) => x.id === sesionId);
    if (!s || s.estado === 'abierta') return;
    if (s.estado === 'cerrada') {
      throw new ErrorApi(400, 'La sesion de caja esta cerrada: no se admite el registro', 'P0001');
    }
    if (this.ctx.rol() !== 'cobrador') return;
    if (String(creado ?? this.iso()) > String(s.precierre_en)) {
      throw new ErrorApi(400, MENSAJE_PRECIERRE_SERVIDOR, 'P0001');
    }
  }

  /** Efectivo que sale de la caja al crear o renovar un crédito. */
  desembolsar(sesionId: string, monto: number): void {
    this.movimientos.push({
      id: this.nuevoId(),
      sesion_caja_id: sesionId,
      tipo: 'desembolso_credito',
      monto,
      nota: 'Desembolso de crédito',
      estado_confirmacion: 'confirmado',
      creada_en: this.iso(),
    });
  }

  gastoRecibido(f: Fila): void {
    this.validarRegistro(f.sesion_caja_id, f.client_created_at);
    const tope = this.tope();
    const previo = this.gastos
      .filter((g) => g.sesion_caja_id === f.sesion_caja_id && !g.rechazado)
      .reduce((s, g) => s + g.monto, 0);
    const requiere = tope !== null && previo + Number(f.monto) > tope;
    if (requiere && !f.foto_recibo_path) {
      throw new ErrorApi(400, 'violates check constraint "gastos_foto_chk"', '23514');
    }
    this.gastos.push({
      id: String(f.id),
      sesion_caja_id: String(f.sesion_caja_id),
      categoria: String(f.categoria),
      monto: Number(f.monto),
      nota: (f.nota as string | null) ?? null,
      foto_recibo_path: (f.foto_recibo_path as string | null) ?? null,
      requiere_aprobacion: requiere,
      aprobado_en: null,
      rechazado: false,
    });
  }

  estaCerrada(sesionId: unknown): boolean {
    return this.sesiones.some((x) => x.id === sesionId && x.estado === 'cerrada');
  }

  /** Imita `reintegro_interno`: nunca genera cargos. */
  propuesta(sesionId: unknown, monto: number, previos: number): PropuestaReintegro {
    const s = this.sesiones.find((x) => x.id === sesionId);
    if (s?.estado !== 'cerrada') return { aplica: false, reintegro: 0 };
    const faltante = Math.max(0, -(s.diferencia ?? 0));
    const justificadoTotal = s.tratamiento === 'descuento_cobrador' ? 0 : faltante;
    const reintegro =
      Math.max(0, previos + monto - justificadoTotal) - Math.max(0, previos - justificadoTotal);
    return {
      aplica: true,
      reintegro,
      monto,
      faltante,
      justificado: monto - reintegro,
      tratamiento: s.tratamiento,
    };
  }

  reintegrar(sesionId: unknown, monto: number, motivo: string): void {
    const s = this.sesion(sesionId);
    this.anotar(
      s.cobrador_id,
      'abono',
      'reintegro_rechazo_post_cierre',
      monto,
      `Reintegro por pago rechazado después del cierre: ${motivo}`,
    );
  }

  private anotar(
    cobradorId: string,
    tipo: 'cargo' | 'abono',
    origen: CuentaCobrador['movimientos'][number]['origen'],
    monto: number,
    motivo: string,
    idFijo?: string,
  ): string {
    const idMov = idFijo ?? this.nuevoId();
    this.cuenta.push({
      id: idMov,
      cobrador_id: cobradorId,
      tipo,
      origen,
      monto,
      motivo,
      creado_en: this.iso(),
    });
    return idMov;
  }

  // ------------------------------------------------------------------- RPC
  rpc(nombre: string, args: Fila): { valor: unknown } | null {
    switch (nombre) {
      case 'panel_cajas':
        return { valor: this.panel() };
      case 'abrir_cajas_del_dia':
        return {
          valor: this.abrirVarias(args.p_bases as Array<{ ruta_id: string; base: number }>),
        };
      case 'resumen_caja':
        return { valor: this.resumen(args.p_sesion_id) };
      case 'registrar_movimiento_caja':
        return { valor: this.movimiento(args.p as Fila) };
      case 'confirmar_entrega':
        return { valor: this.confirmar(args) };
      case 'resolver_gasto':
        return { valor: this.resolver(args) };
      case 'precerrar_caja':
        return { valor: this.precerrar(args) };
      case 'cerrar_caja':
        return { valor: this.cerrar(args) };
      case 'cuentas_cobradores':
        return { valor: this.cuentas() };
      case 'registrar_abono_cobrador':
        return { valor: this.abono(args.p as Fila) };
      default:
        return null;
    }
  }

  private panel(): PanelCajas {
    this.gestion();
    // Como en el servidor: rutas activas, o las que ya tienen caja hoy.
    const visibles = this.rutas.filter(
      (r) =>
        r.activa !== false ||
        this.sesiones.some((s) => s.ruta_id === r.id && s.fecha === this.ctx.hoy()),
    );
    const rutas: FilaPanel[] = visibles.map((r) => {
      const s = this.sesiones.find((x) => x.ruta_id === r.id && x.fecha === this.ctx.hoy());
      const esperado = !s ? null : s.estado === 'cerrada' ? s.esperado : this.ecuacion(s).esperado;
      const pend = s ? this.pendientes(s) : { gastos: 0, entregas: 0 };
      return {
        ruta_id: r.id,
        ruta_nombre: r.nombre,
        cobrador: r.cobrador,
        sesion_id: s?.id ?? null,
        estado: s?.estado ?? null,
        base_inicial: s?.base_inicial ?? null,
        esperado,
        declarado: s?.declarado ?? null,
        contado: s?.contado ?? null,
        diferencia:
          s?.estado === 'cerrada'
            ? s.diferencia
            : s && s.declarado !== null && esperado !== null
              ? s.declarado - esperado
              : null,
        gastos_pendientes: pend.gastos,
        entregas_pendientes: pend.entregas,
        digitales_por_verificar: s ? this.ctx.digitalesPorVerificar(s.id).n : 0,
        anteriores_abiertas: [],
      };
    });
    return { fecha: this.ctx.hoy(), rutas };
  }

  private abrirVarias(bases: Array<{ ruta_id: string; base: number }>): unknown {
    this.gestion();
    return bases.map(({ ruta_id, base }) => {
      const ruta = this.rutas.find((r) => r.id === ruta_id);
      if (!ruta?.cobrador) throw estadoMalo('La ruta no tiene un cobrador activo');
      if (!Number.isInteger(base) || base < 0) throw invalido('La base debe ser un entero >= 0');
      const ya = this.sesiones.find((s) => s.ruta_id === ruta_id && s.fecha === this.ctx.hoy());
      const s = ya ?? this.nuevaSesion(this.nuevoId(), ruta, base);
      return { sesion_id: s.id, ruta_id, estado: s.estado, creada: !ya };
    });
  }

  private resumen(sesionId: unknown): ResumenCaja {
    const s = this.sesion(sesionId);
    const rol = this.ctx.rol();
    if (rol === 'cobrador' && s.cobrador_id !== this.ctx.perfil) throw prohibido();
    const oculto = rol === 'cobrador' && s.estado !== 'cerrada' && this.ciego();
    const ruta = this.rutas.find((r) => r.id === s.ruta_id);
    const base: ResumenCaja = {
      sesion: {
        id: s.id,
        ruta_id: s.ruta_id,
        fecha: s.fecha,
        estado: s.estado,
        cobrador_id: s.cobrador_id,
        ruta_nombre: ruta?.nombre ?? 'Ruta',
        cobrador_nombre: this.nombreCobrador(s.cobrador_id),
        precierre_en: s.precierre_en,
      },
      oculto,
      declarado: s.declarado,
      terminos: null,
      esperado: null,
      contado: null,
      diferencia: null,
      tratamiento: null,
      nota_cierre: null,
    };
    if (oculto) return base;
    const { esperado, ...terminos } = s.terminos ?? this.ecuacion(s);
    const digitales = this.ctx.digitalesPorVerificar(s.id);
    return {
      ...base,
      terminos,
      esperado: s.estado === 'cerrada' ? s.esperado : esperado,
      contado: s.contado,
      diferencia: s.diferencia,
      tratamiento: s.tratamiento,
      nota_cierre: s.nota_cierre,
      pendientes: this.pendientes(s),
      informativos: { digitales_por_verificar: digitales.n, digitales_monto: digitales.monto },
      gastos: this.gastos
        .filter((g) => g.sesion_caja_id === s.id)
        .map((g) => ({
          id: g.id,
          categoria: g.categoria,
          monto: g.monto,
          nota: g.nota,
          foto_path: g.foto_recibo_path,
          estado: g.rechazado
            ? 'rechazado'
            : g.requiere_aprobacion && !g.aprobado_en
              ? 'pendiente'
              : 'aprobado',
        })),
      movimientos: this.movimientos
        .filter((m) => m.sesion_caja_id === s.id)
        .map((m) => ({
          id: m.id,
          tipo: m.tipo,
          monto: m.monto,
          nota: m.nota,
          estado: m.estado_confirmacion,
        })),
    };
  }

  private movimiento(p: Fila): string {
    const idMov = String(p.id);
    if (this.movimientos.some((m) => m.id === idMov)) return idMov;
    const s = this.sesion(p.sesion_caja_id);
    const rol = this.ctx.rol();
    const tipo = p.tipo as 'inyeccion' | 'entrega_parcial';
    if (rol === 'cobrador' && tipo !== 'entrega_parcial') throw prohibido();
    const monto = Number(p.monto);
    if (!Number.isInteger(monto) || monto <= 0) {
      throw invalido('El monto debe ser un entero mayor que cero');
    }
    this.validarRegistro(s.id, p.client_created_at);
    this.movimientos.push({
      id: idMov,
      sesion_caja_id: s.id,
      tipo,
      monto,
      nota: (p.nota as string | null) ?? null,
      // En la demostración quien entra como cobrador es quien registra.
      estado_confirmacion:
        rol === 'cobrador' && tipo === 'entrega_parcial' ? 'por_confirmar' : 'confirmado',
      creada_en: this.iso(),
    });
    return idMov;
  }

  private confirmar(a: Fila): null {
    this.gestion();
    const m = this.movimientos.find((x) => x.id === a.p_movimiento_id);
    if (!m) throw prohibido();
    if (m.estado_confirmacion !== 'por_confirmar') {
      throw estadoMalo('La entrega no esta pendiente de confirmacion');
    }
    m.estado_confirmacion = a.p_recibida ? 'confirmado' : 'rechazado';
    m.motivo_rechazo = a.p_recibida ? null : String(a.p_motivo);
    return null;
  }

  private resolver(a: Fila): null {
    this.gestion();
    const g = this.gastos.find((x) => x.id === a.p_gasto_id);
    if (!g) throw prohibido();
    if (!g.requiere_aprobacion || g.aprobado_en || g.rechazado) {
      throw estadoMalo('El gasto no esta pendiente de aprobacion');
    }
    if (a.p_aprobar) g.aprobado_en = this.iso();
    else g.rechazado = true;
    return null;
  }

  private precerrar(a: Fila): unknown {
    const s = this.sesion(a.p_sesion_id);
    if (s.cobrador_id !== this.ctx.perfil) throw prohibido();
    if (s.precierre_id !== a.p_id) {
      if (s.estado !== 'abierta') {
        throw new ErrorApi(400, 'La caja ya está en precierre o cerrada', 'P0001');
      }
      s.estado = 'precerrada';
      s.declarado = Number(a.p_efectivo_declarado);
      s.precierre_id = String(a.p_id);
      s.precierre_en = String(a.p_creado_en ?? this.iso());
    }
    return {
      sesion_id: s.id,
      estado: s.estado,
      efectivo_declarado: s.declarado,
      ...(this.ciego() ? {} : { esperado: this.ecuacion(s).esperado }),
    };
  }

  private cerrar(a: Fila): unknown {
    this.gestion();
    const s = this.sesion(a.p_sesion_id);
    if (s.estado === 'cerrada') throw estadoMalo('La sesion de caja ya esta cerrada');
    const pend = this.pendientes(s);
    if (pend.gastos > 0) throw estadoMalo('Hay gastos pendientes de aprobacion');
    if (pend.entregas > 0) throw estadoMalo('Hay entregas pendientes de confirmacion');
    const contado = Number(a.p_efectivo_contado);
    if (!Number.isInteger(contado) || contado < 0) {
      throw invalido('El efectivo contado debe ser un entero >= 0');
    }
    const terminos = this.ecuacion(s);
    const dif = contado - terminos.esperado;
    const nota = String(a.p_nota ?? '').trim() || null;
    let tratamiento = (a.p_tratamiento as Tratamiento | null) ?? null;
    if (dif < 0) {
      if (tratamiento !== 'descuento_cobrador' && tratamiento !== 'novedad_justificada') {
        throw invalido('Hay un faltante: elige el tratamiento');
      }
      if (tratamiento === 'novedad_justificada' && !nota) {
        throw invalido('La novedad justificada exige una nota');
      }
    } else if (dif > 0) {
      if (!nota) throw invalido('Hay un sobrante: escribe una nota');
      tratamiento = 'sobrante';
    } else tratamiento = null;
    Object.assign(s, {
      estado: 'cerrada',
      contado,
      esperado: terminos.esperado,
      diferencia: dif,
      tratamiento,
      nota_cierre: nota,
      terminos,
      cerrada_en: this.iso(),
    } satisfies Partial<SesionDemo>);
    if (tratamiento === 'descuento_cobrador') {
      this.anotar(s.cobrador_id, 'cargo', 'faltante_arqueo', -dif, nota ?? 'Faltante en el arqueo');
    }
    return { esperado: terminos.esperado, contado, diferencia: dif, tratamiento };
  }

  private saldo(cobradorId: string): number {
    return this.cuenta
      .filter((m) => m.cobrador_id === cobradorId)
      .reduce((s, m) => s + (m.tipo === 'cargo' ? m.monto : -m.monto), 0);
  }

  private cuentas(): CuentaCobrador[] {
    const soloYo = this.ctx.rol() === 'cobrador';
    const ids = [...new Set(this.cuenta.map((m) => m.cobrador_id))].filter(
      (c) => !soloYo || c === this.ctx.perfil,
    );
    return ids.map((c) => ({
      cobrador_id: c,
      nombre: this.nombreCobrador(c),
      saldo: this.saldo(c),
      movimientos: this.cuenta.filter((m) => m.cobrador_id === c).reverse(),
    }));
  }

  private abono(p: Fila): string {
    if (this.ctx.rol() !== 'admin') throw prohibido();
    const idAbono = String(p.id);
    if (this.cuenta.some((m) => m.id === idAbono)) return idAbono;
    const monto = Number(p.monto);
    const motivo = String(p.motivo ?? '').trim();
    const origen = p.origen as 'abono_cobrador' | 'condonacion' | 'cargo_manual';
    if (!motivo) throw invalido('El motivo es obligatorio');
    if (!Number.isInteger(monto) || monto <= 0) {
      throw invalido('El monto debe ser un entero mayor que cero');
    }
    const deuda = this.saldo(String(p.cobrador_id));
    if (origen !== 'cargo_manual' && monto > deuda) {
      throw invalido(`El monto supera lo que debe el cobrador (${pesosTxt(Math.max(0, deuda))})`);
    }
    return this.anotar(
      String(p.cobrador_id),
      origen === 'cargo_manual' ? 'cargo' : 'abono',
      origen,
      monto,
      motivo,
      idAbono,
    );
  }

  // ----------------------------------------------------------------- semilla
  /** Rutas ficticias para el panel: precerrada con faltante, con pendientes, cerrada y sin abrir. */
  sembrarPanel(idRuta: (n: number) => string): void {
    const ruta = (n: number, nombre: string, persona: string): RutaDemo => ({
      id: idRuta(n),
      nombre,
      cobrador: { id: id('0000a002', n), nombre: persona },
    });
    const norte = ruta(2, 'Ruta Norte (ficticia)', 'Laura Prueba (ficticia)');
    const sur = ruta(3, 'Ruta Sur (ficticia)', 'Pedro Ejemplo (ficticio)');
    const oriente = ruta(4, 'Ruta Oriente (ficticia)', 'Nidia Muestra (ficticia)');
    const occidente = ruta(5, 'Ruta Occidente (ficticia)', 'Óscar Demo (ficticio)');
    this.rutas.push(norte, sur, oriente, occidente);

    // Norte: precerrada; declaró 115.000 y el esperado es 120.000.
    const sNorte = this.nuevaSesion(id('0000a003', 12), norte, 40_000, {
      estado: 'precerrada',
      declarado: 115_000,
      precierre_id: id('0000b100', 1),
      precierre_en: this.iso(),
      pagosFijos: [{ monto: 86_000, metodo: 'efectivo' }],
    });
    this.gastos.push(this.gastoDemo(1, sNorte.id, 'gasolina', 6_000, false));

    const sSur = this.nuevaSesion(id('0000a003', 13), sur, 30_000, {
      pagosFijos: [
        { monto: 54_000, metodo: 'efectivo' },
        { monto: 20_000, metodo: 'digital', cuenta_destino: 'negocio' },
      ],
    });
    this.gastos.push(this.gastoDemo(2, sSur.id, 'mantenimiento', 35_000, true));
    this.movimientos.push({
      id: id('0000b200', 1),
      sesion_caja_id: sSur.id,
      tipo: 'entrega_parcial',
      monto: 25_000,
      nota: null,
      estado_confirmacion: 'por_confirmar',
      creada_en: this.iso(),
    });

    this.nuevaSesion(id('0000a003', 14), oriente, 20_000, {
      estado: 'cerrada',
      declarado: 90_000,
      contado: 90_000,
      esperado: 90_000,
      diferencia: 0,
      pagosFijos: [{ monto: 70_000, metodo: 'efectivo' }],
    });

    this.anotar(
      norte.cobrador!.id,
      'cargo',
      'faltante_arqueo',
      3_000,
      'Faltante de una jornada anterior',
    );
  }

  private gastoDemo(
    n: number,
    sesionId: string,
    categoria: string,
    monto: number,
    requiere: boolean,
  ): GastoDemo {
    return {
      id: id('0000b300', n),
      sesion_caja_id: sesionId,
      categoria,
      monto,
      nota: requiere ? 'Arreglo de la moto (ficticio)' : null,
      foto_recibo_path: requiere ? `demo/gastos/${id('0000b300', n)}.webp` : null,
      requiere_aprobacion: requiere,
      aprobado_en: null,
      rechazado: false,
    };
  }
}
