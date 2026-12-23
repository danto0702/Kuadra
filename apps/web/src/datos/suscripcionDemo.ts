/**
 * Planes, suscripción y plataforma en memoria (datos ficticios), con las reglas de
 * docs/SUSCRIPCIONES.md: estados, solo lectura, límite de rutas, precio, crédito y pagos.
 */
import { sumarDias } from '@kuadra/dominio';
import { ErrorApi } from './api';
import { CONTRASENA_DEMO, CORREO_DEMO } from './demo';
import { MINIMO_EN_LINEA } from './pagosEnLinea';
import type { PagoEnLineaPlataforma, ResultadoSimulado } from './pagosEnLinea';
import type {
  Ajustes,
  ApiPlataforma,
  DetalleEmpresa,
  Enlace,
  Evento,
  FilaEmpresa,
  PagoPlan,
  Plan,
  Precio,
  Servicio,
  Solicitud,
} from './plataforma';
import { diasEntre, MENSAJE_SOLO_LECTURA } from './suscripcion';
import type { Ciclo, EstadoSuscripcion, Suscripcion } from './suscripcion';
import type { SoporteDemo } from './soporteDemo';

export type VarianteDemo = 'prueba' | 'por_vencer' | 'activa' | 'gracia' | 'solo_lectura';

export interface OpcionesSuscripcionDemo {
  variante?: VarianteDemo;
  /** La cuenta de demostración también administra la plataforma. */
  plataforma?: boolean;
  orgId: string;
  orgNombre: string;
  hoy(): string;
  ahora(): number;
  rutasActivas(): number;
  usuarios(): number;
  soporte: SoporteDemo;
}

interface Estado {
  tipo: 'prueba' | 'pagada';
  plan_codigo: string;
  ciclo: Ciclo | null;
  rutas_adicionales: number;
  rutas_plan: number | null;
  vigente_desde: string;
  vigente_hasta: string;
  precio_pactado: number | null;
  precio_pactado_hasta: string | null;
  precio_pactado_plan: string | null;
}

interface Empresa {
  id: string;
  nombre: string;
  creada_en: string;
  admin_nombre: string;
  admin_correo: string;
  usuarios: number;
  rutas: number;
  activa: boolean;
  estado: Estado;
  servicios: Map<string, Servicio['estado']>;
}

type PagoDemo = PagoPlan & { anterior?: Estado };
type IntentoDemo = Omit<PagoEnLineaPlataforma, 'org_nombre'> & { pruebas: boolean };
type Fila = Record<string, unknown>;

const plan = (
  codigo: string,
  nombre: string,
  descripcion: string,
  rutas: number,
  mensual: number,
  adicional: number | null,
  orden: number,
  extra: Partial<Plan> = {},
): Plan => ({
  codigo,
  nombre,
  descripcion,
  rutas_incluidas: rutas,
  precio_mensual: mensual,
  precio_anual: mensual * 10,
  precio_ruta_adicional: adicional,
  soporte_prioritario: false,
  ayuda_inicial: false,
  recomendado: false,
  activo: true,
  orden,
  ...extra,
});

export const planesDemo = (): Plan[] => [
  plan('independiente', 'Independiente', 'Para quien maneja una sola ruta.', 1, 69_000, null, 1),
  plan('negocio', 'Negocio', 'Para negocios con varias rutas.', 3, 179_000, 55_000, 2, {
    recomendado: true,
  }),
  plan(
    'crecimiento',
    'Crecimiento',
    'Para operaciones que están creciendo, con soporte prioritario.',
    8,
    399_000,
    50_000,
    3,
    { soporte_prioritario: true },
  ),
  plan(
    'empresa',
    'Empresa',
    'Con soporte prioritario y ayuda con la carga inicial.',
    20,
    799_000,
    40_000,
    4,
    {
      soporte_prioritario: true,
      ayuda_inicial: true,
    },
  ),
];

/** Un mes o un año después, menos un día; si el día no existe, el último del mes. */
export function finPeriodo(desde: string, ciclo: Ciclo): string {
  const [a, m, d] = desde.split('-').map(Number) as [number, number, number];
  const anio = ciclo === 'anual' ? a + 1 : a;
  const mes = ciclo === 'anual' ? m - 1 : m;
  const ultimo = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
  const f = new Date(Date.UTC(anio, mes, Math.min(d, ultimo))).toISOString().slice(0, 10);
  return d > ultimo ? f : sumarDias(f, -1);
}

const error = (mensaje: string, codigo: string, estado = 400) =>
  new ErrorApi(estado, mensaje, codigo);
const sinPermiso = () => error('Sin permiso', '42501', 403);
const texto = (v: unknown) => String(v ?? '').trim();

export class SuscripcionDemo {
  readonly planes = planesDemo();
  readonly pagos: PagoDemo[] = [];
  readonly solicitudes: Solicitud[] = [];
  readonly eventos: Array<Evento & { org_id: string | null }> = [];
  ajustes: Ajustes = {
    instrucciones_pago:
      'Paga por Nequi o Bre-B a la llave @pagos-demo (ficticia) y escribe la referencia abajo.',
    contacto_whatsapp: '3000000000',
    contacto_correo: 'soporte@demo.example',
  };
  private readonly servicios = [
    {
      codigo: 'whatsapp_api',
      nombre: 'Recordatorios automáticos por WhatsApp',
      descripcion: 'Envío automático de recordatorios de pago. Todavía no está disponible.',
      disponible: false,
      precio_mensual: null as number | null,
    },
  ];
  private readonly empresas: Empresa[] = [];
  /** Intentos de pago en línea (simulados). */
  readonly enLinea: IntentoDemo[] = [];
  private sesionPlataforma = false;
  private contador = 0;

  constructor(private readonly ctx: OpcionesSuscripcionDemo) {
    this.empresas.push({
      id: ctx.orgId,
      nombre: ctx.orgNombre,
      creada_en: `${sumarDias(ctx.hoy(), -20)}T15:00:00.000Z`,
      admin_nombre: 'Dueña de demostración',
      admin_correo: CORREO_DEMO,
      usuarios: 0,
      rutas: 0,
      activa: true,
      estado: this.estadoDe('prueba'),
      servicios: new Map(),
    });
    this.poner(ctx.variante ?? 'prueba');
    this.sembrarPlataforma();
  }

  // ------------------------------------------------------------------ estado
  private estadoDe(variante: VarianteDemo): Estado {
    const hoy = this.ctx.hoy();
    const hasta = {
      prueba: sumarDias(hoy, 10),
      por_vencer: sumarDias(hoy, 3),
      activa: sumarDias(hoy, 20),
      gracia: sumarDias(hoy, -2),
      solo_lectura: sumarDias(hoy, -9),
    }[variante];
    const pagada = variante !== 'prueba' && variante !== 'por_vencer';
    return {
      tipo: pagada ? 'pagada' : 'prueba',
      plan_codigo: 'negocio',
      ciclo: pagada ? 'mensual' : null,
      rutas_adicionales: 0,
      rutas_plan: pagada ? 3 : null,
      vigente_desde: sumarDias(hasta, pagada ? -29 : -13),
      vigente_hasta: hasta,
      precio_pactado: null,
      precio_pactado_hasta: null,
      precio_pactado_plan: null,
    };
  }

  /** Para la demostración y las pruebas: simula que el plan vence o se reactiva. */
  poner(variante: VarianteDemo): void {
    this.empresa(this.ctx.orgId).estado = this.estadoDe(variante);
  }

  private empresa(id: unknown): Empresa {
    const e = this.empresas.find((x) => x.id === id);
    if (!e) throw error('Organizacion no encontrada', '22023');
    return e;
  }

  private rutasDe(e: Empresa): number {
    return e.id === this.ctx.orgId ? this.ctx.rutasActivas() : e.rutas;
  }

  private limite(s: Estado, planCodigo = s.plan_codigo, adicionales = s.rutas_adicionales) {
    if (s.tipo === 'prueba') return 20;
    const incluidas =
      s.rutas_plan ?? this.planes.find((p) => p.codigo === planCodigo)!.rutas_incluidas;
    return incluidas + adicionales;
  }

  objeto(orgId: string = this.ctx.orgId): Suscripcion {
    const e = this.empresa(orgId);
    const s = e.estado;
    const hoy = this.ctx.hoy();
    const gracia = sumarDias(s.vigente_hasta, 5);
    const estado: EstadoSuscripcion = !e.activa
      ? 'suspendida'
      : hoy <= s.vigente_hasta
        ? s.tipo === 'prueba'
          ? 'prueba'
          : 'activa'
        : hoy <= gracia
          ? 'gracia'
          : 'solo_lectura';
    const p = this.planes.find((x) => x.codigo === s.plan_codigo)!;
    return {
      org_id: e.id,
      estado,
      tipo: s.tipo,
      solo_lectura: hoy > gracia,
      vigente_desde: s.vigente_desde,
      vigente_hasta: s.vigente_hasta,
      solo_lectura_desde: sumarDias(s.vigente_hasta, 6),
      dias_restantes: diasEntre(hoy, s.vigente_hasta),
      plan: { codigo: p.codigo, nombre: p.nombre },
      ciclo: s.ciclo,
      rutas_activas: this.rutasDe(e),
      rutas_limite: this.limite(s),
      rutas_adicionales: s.rutas_adicionales,
    };
  }

  /** Como los disparadores del servidor: en solo lectura no se registra nada. */
  exigirVigente(): void {
    if (this.objeto().solo_lectura) throw error(MENSAJE_SOLO_LECTURA, 'KU402');
  }

  /** Antes de crear o activar una ruta. */
  exigirCupoRuta(): void {
    const s = this.objeto();
    if (s.rutas_activas + 1 > s.rutas_limite) {
      throw error(
        `Tu plan permite ${s.rutas_limite} ruta(s) activa(s). Cambia de plan o agrega rutas`,
        'KU403',
      );
    }
  }

  // ------------------------------------------------------------------ precio
  precio(
    orgId: unknown,
    codigo: unknown,
    ciclo: unknown,
    adicionales: unknown,
  ): Precio & {
    cambio: boolean;
  } {
    const e = this.empresa(orgId);
    const s = e.estado;
    const p = this.planes.find((x) => x.codigo === codigo);
    if (!p || (!p.activo && p.codigo !== s.plan_codigo)) {
      throw error('El plan no esta disponible', '22023');
    }
    if (ciclo !== 'mensual' && ciclo !== 'anual') {
      throw error('El ciclo debe ser mensual o anual', '22023');
    }
    const n = Number(adicionales ?? 0);
    if (!Number.isInteger(n) || n < 0 || n > 500) {
      throw error('Numero de rutas adicionales no valido', '22023');
    }
    if (n > 0 && p.precio_ruta_adicional === null) {
      throw error(`El plan ${p.nombre} no admite rutas adicionales`, '22023');
    }
    const hoy = this.ctx.hoy();
    const factor = ciclo === 'anual' ? 10 : 1;
    let base = ciclo === 'anual' ? p.precio_anual : p.precio_mensual;
    let pactado = false;
    if (
      s.precio_pactado !== null &&
      s.precio_pactado_plan === p.codigo &&
      hoy <= s.precio_pactado_hasta!
    ) {
      base = s.precio_pactado * factor;
      pactado = true;
    }
    const extra = n * (p.precio_ruta_adicional ?? 0) * factor;
    const cambio =
      s.tipo === 'pagada' &&
      hoy <= s.vigente_hasta &&
      (s.plan_codigo !== p.codigo || s.rutas_adicionales !== n);
    let credito = 0;
    if (cambio) {
      // Lo pagado y no usado (hoy cuenta como día por usar).
      for (const x of this.pagos) {
        if (x.org_id !== e.id || x.estado !== 'confirmado') continue;
        const total = diasEntre(x.periodo_desde!, x.periodo_hasta!) + 1;
        const fin = x.periodo_hasta! < s.vigente_hasta ? x.periodo_hasta! : s.vigente_hasta;
        const desde = x.periodo_desde! > hoy ? x.periodo_desde! : hoy;
        const quedan = Math.max(0, diasEntre(desde, fin) + 1);
        credito += Math.floor(((x.monto + x.credito) * quedan) / total);
      }
    }
    const desde =
      !cambio && hoy <= sumarDias(s.vigente_hasta, 5) ? sumarDias(s.vigente_hasta, 1) : hoy;
    return {
      total: Math.max(base + extra - credito, 0),
      base,
      adicionales: extra,
      credito,
      pactado,
      desde,
      hasta: finPeriodo(desde, ciclo),
      cambio,
    };
  }

  private exigirCabe(e: Empresa, codigo: string, adicionales: number): void {
    const limite = this.planes.find((p) => p.codigo === codigo)!.rutas_incluidas + adicionales;
    const activas = this.rutasDe(e);
    if (activas > limite) {
      throw error(
        `Tienes ${activas} rutas activas y ese plan permite ${limite}. Desactiva rutas o elige otro plan`,
        'KU403',
      );
    }
  }

  private nuevoPago(p: Fila, monto: number, precio: Precio & { cambio: boolean }): PagoDemo {
    return {
      id: texto(p.id),
      org_id: texto(p.org_id),
      estado: 'reportado',
      monto,
      medio: texto(p.medio),
      referencia: texto(p.referencia),
      plan_codigo: texto(p.plan),
      ciclo: p.ciclo as Ciclo,
      rutas_adicionales: Number(p.rutas_adicionales ?? 0),
      reportado_en: new Date(this.ctx.ahora()).toISOString(),
      resuelto_en: null,
      motivo: texto(p.motivo) || null,
      periodo_desde: null,
      periodo_hasta: null,
      credito: precio.credito,
      cambio: precio.cambio,
    };
  }

  private confirmar(x: PagoDemo): void {
    const e = this.empresa(x.org_id);
    this.exigirCabe(e, x.plan_codigo, x.rutas_adicionales);
    const s = e.estado;
    const hoy = this.ctx.hoy();
    const desde =
      !x.cambio && hoy <= sumarDias(s.vigente_hasta, 5) ? sumarDias(s.vigente_hasta, 1) : hoy;
    x.anterior = { ...s };
    x.estado = 'confirmado';
    x.resuelto_en = new Date(this.ctx.ahora()).toISOString();
    x.periodo_desde = desde;
    x.periodo_hasta = finPeriodo(desde, x.ciclo);
    e.estado = {
      ...s,
      tipo: 'pagada',
      plan_codigo: x.plan_codigo,
      ciclo: x.ciclo,
      rutas_adicionales: x.rutas_adicionales,
      rutas_plan: this.planes.find((p) => p.codigo === x.plan_codigo)!.rutas_incluidas,
      vigente_desde:
        s.tipo === 'pagada' && desde === sumarDias(s.vigente_hasta, 1)
          ? s.vigente_desde
          : desde < hoy
            ? desde
            : hoy,
      vigente_hasta: x.periodo_hasta,
    };
  }

  private evento(accion: string, orgId: string | null, datos: Fila = {}): void {
    this.contador += 1;
    this.eventos.unshift({
      id: this.contador,
      org_id: orgId,
      accion,
      datos,
      creado_en: new Date(this.ctx.ahora()).toISOString(),
    });
  }

  private pagoPublico(x: PagoDemo): PagoPlan {
    const { anterior, ...resto } = x;
    void anterior;
    return { ...resto };
  }

  private pagosDe(orgId: string): PagoPlan[] {
    return this.pagos
      .filter((p) => p.org_id === orgId)
      .map((p) => this.pagoPublico(p))
      .reverse();
  }

  private serviciosDe(e: Empresa): Servicio[] {
    return this.servicios.map((s) => ({ ...s, estado: e.servicios.get(s.codigo) ?? null }));
  }

  // ----------------------------------------------------------------- empresa
  /** RPC de "Mi plan". `undefined` = no es una función de suscripción. */
  rpcEmpresa(nombre: string, args: Fila, esAdmin: boolean): { valor: unknown } | undefined {
    const exigirAdmin = (orgId: unknown) => {
      if (!esAdmin || orgId !== this.ctx.orgId) throw sinPermiso();
    };
    if (nombre === 'mi_suscripcion') {
      exigirAdmin(args.p_org_id);
      const e = this.empresa(args.p_org_id);
      return {
        valor: structuredClone({
          suscripcion: this.objeto(),
          planes: this.planes.filter((p) => p.activo || p.codigo === e.estado.plan_codigo),
          pagos: this.pagosDe(e.id).slice(0, 24),
          servicios: this.serviciosDe(e),
          ajustes: this.ajustes,
          precio_pactado: e.estado.precio_pactado,
          precio_pactado_hasta: e.estado.precio_pactado_hasta,
        }),
      };
    }
    if (nombre === 'calcular_precio') {
      exigirAdmin(args.p_org_id);
      return { valor: this.calculo(args) };
    }
    if (nombre === 'estado_pago_en_linea') {
      exigirAdmin(args.p_org_id);
      const { estado, monto } = this.estadoEnLinea(args.p_org_id, args.p_referencia);
      return { valor: { estado, monto } };
    }
    if (nombre === 'reportar_pago_suscripcion') {
      const p = args.p as Fila;
      exigirAdmin(p.org_id);
      return { valor: this.reportar(p) };
    }
    if (nombre === 'solicitar_servicio') {
      exigirAdmin(args.p_org_id);
      const s = this.servicios.find((x) => x.codigo === args.p_codigo);
      if (!s?.disponible) throw error('Ese servicio todavia no esta disponible', '22023');
      this.empresa(args.p_org_id).servicios.set(s.codigo, 'solicitado');
      return { valor: null };
    }
    return undefined;
  }

  private calculo(args: Fila): Precio {
    const { cambio, ...precio } = this.precio(
      args.p_org_id,
      args.p_plan,
      args.p_ciclo,
      args.p_rutas_adicionales,
    );
    void cambio;
    return precio;
  }

  private reportar(p: Fila): string {
    const id = texto(p.id);
    if (this.pagos.some((x) => x.id === id)) return id;
    if (!texto(p.medio) || !texto(p.referencia)) {
      throw error('Indica el medio de pago y la referencia', '22023');
    }
    if (this.pagos.some((x) => x.org_id === p.org_id && x.estado === 'reportado')) {
      throw error('Ya tienes un pago por confirmar', '55000');
    }
    const precio = this.precio(p.org_id, p.plan, p.ciclo, p.rutas_adicionales);
    this.exigirCabe(this.empresa(p.org_id), texto(p.plan), Number(p.rutas_adicionales ?? 0));
    if (precio.cambio && precio.credito >= precio.base + precio.adicionales) {
      throw error('Escríbenos para hacer este cambio', '55000');
    }
    this.pagos.push(this.nuevoPago(p, precio.total, precio));
    return id;
  }

  // ----------------------------------------------------------- pago en línea
  private referenciaNueva(): string {
    this.contador += 1;
    return `KUA-${this.contador.toString(16).padStart(32, '0')}`;
  }

  crearEnLinea(p: Fila, pruebas: boolean): { referencia: string; monto: number } {
    if (p.org_id !== this.ctx.orgId) throw sinPermiso();
    const precio = this.precio(p.org_id, p.plan, p.ciclo, p.rutas_adicionales);
    this.exigirCabe(this.empresa(p.org_id), texto(p.plan), Number(p.rutas_adicionales ?? 0));
    if (precio.cambio && precio.credito >= precio.base + precio.adicionales) {
      throw error('Escríbenos para hacer este cambio', '55000');
    }
    if (precio.total < MINIMO_EN_LINEA) {
      throw error('El valor es muy bajo para pagar en línea', '55000');
    }
    const intento = this.intento(this.referenciaNueva(), p, precio.total, pruebas);
    this.enLinea.push(intento);
    return { referencia: intento.referencia, monto: intento.monto };
  }

  private intento(referencia: string, p: Fila, monto: number, pruebas: boolean): IntentoDemo {
    return {
      referencia,
      org_id: texto(p.org_id),
      estado: 'creado',
      monto,
      motivo: null,
      plan_codigo: texto(p.plan),
      ciclo: p.ciclo as Ciclo,
      rutas_adicionales: Number(p.rutas_adicionales ?? 0),
      wompi_id: null,
      medio: null,
      creado_en: new Date(this.ctx.ahora()).toISOString(),
      nota_cierre: null,
      pruebas,
    };
  }

  /** Lo que haría Wompi: un pago aprobado se aplica solo, o queda por revisar. */
  resolverEnLinea(referencia: string, resultado: ResultadoSimulado): string {
    const i = this.enLinea.find((x) => x.referencia === referencia);
    if (!i) throw error('Pago no encontrado', 'P0002', 404);
    i.wompi_id = `demo-${referencia.slice(-8)}`;
    i.medio = 'CARD';
    if (resultado === 'rechazado') i.estado = 'rechazado';
    if (resultado === 'por_revisar')
      Object.assign(i, { estado: 'por_revisar', motivo: 'suscripcion_cambiada' });
    if (resultado === 'aprobado') this.aplicarEnLinea(i);
    return i.wompi_id;
  }

  private aplicarEnLinea(i: IntentoDemo): void {
    const revisar = (motivo: string) => Object.assign(i, { estado: 'por_revisar', motivo });
    if (i.pruebas) return void revisar('prueba');
    if (this.pagos.some((x) => x.org_id === i.org_id && x.estado === 'reportado')) {
      return void revisar('reporte_pendiente');
    }
    const precio = this.precio(i.org_id, i.plan_codigo, i.ciclo, i.rutas_adicionales);
    const pago = this.nuevoPago(
      {
        id: i.referencia,
        org_id: i.org_id,
        plan: i.plan_codigo,
        ciclo: i.ciclo,
        rutas_adicionales: i.rutas_adicionales,
        medio: 'wompi',
        referencia: i.referencia,
      },
      i.monto,
      precio,
    );
    try {
      this.confirmar(pago);
    } catch {
      return void revisar('rutas');
    }
    this.pagos.push(pago);
    i.estado = 'aprobado';
  }

  /** Para las pruebas: un intento ya terminado, como si se volviera de Wompi tras recargar. */
  sembrarEnLinea(referencia: string, resultado: ResultadoSimulado): void {
    const datos = { org_id: this.ctx.orgId, plan: 'negocio', ciclo: 'mensual' };
    this.enLinea.push(this.intento(referencia, datos, 179_000, false));
    this.resolverEnLinea(referencia, resultado);
  }

  estadoEnLinea(orgId: unknown, referencia: unknown): IntentoDemo {
    if (orgId !== this.ctx.orgId) throw sinPermiso();
    const i = this.enLinea.find((x) => x.referencia === referencia && x.org_id === orgId);
    if (!i) throw error('Pago no encontrado', 'P0002', 404);
    return i;
  }

  // -------------------------------------------------------------- plataforma
  private sembrarPlataforma(): void {
    const hoy = this.ctx.hoy();
    const otra = (
      n: number,
      nombre: string,
      admin: string,
      variante: VarianteDemo,
      usuarios: number,
      rutas: number,
    ) =>
      this.empresas.push({
        id: `0000a0aa-0000-4000-8000-${String(n).padStart(12, '0')}`,
        nombre,
        creada_en: `${sumarDias(hoy, -30 - n)}T15:00:00.000Z`,
        admin_nombre: admin,
        admin_correo: `empresa${n}@demo.example`,
        usuarios,
        rutas,
        activa: true,
        estado: this.estadoDe(variante),
        servicios: new Map(),
      });
    otra(1, 'Comercial La Montaña (ficticia)', 'Pilar Demo', 'activa', 4, 2);
    otra(2, 'Ventas El Puerto (ficticia)', 'Mario Demo', 'gracia', 3, 3);
    otra(3, 'Distribuciones Norte (ficticia)', 'Lucía Demo', 'solo_lectura', 2, 1);
    this.pagos.push({
      ...this.nuevoPago(
        {
          id: '0000a0ab-0000-4000-8000-000000000001',
          org_id: this.empresas[2]!.id,
          plan: 'negocio',
          ciclo: 'mensual',
          medio: 'Nequi',
          referencia: 'DEMO-5512',
        },
        179_000,
        { ...this.precio(this.empresas[2]!.id, 'negocio', 'mensual', 0) },
      ),
    });
    this.enLinea.push({
      ...this.intento(
        this.referenciaNueva(),
        { org_id: this.empresas[1]!.id, plan: 'negocio', ciclo: 'mensual' },
        179_000,
        false,
      ),
      estado: 'por_revisar',
      motivo: 'duplicado',
      wompi_id: 'demo-ficticia-1',
      medio: 'PSE',
    });
    const solicitud = (
      n: number,
      persona: string,
      empresa: string,
      cuenta: Solicitud['cuenta'],
    ): Solicitud => ({
      id: `0000a0ac-0000-4000-8000-${String(n).padStart(12, '0')}`,
      creada_en: `${sumarDias(hoy, -n)}T16:00:00.000Z`,
      persona,
      empresa,
      correo: `solicitud${n}@demo.example`,
      telefono: `300000000${n}`,
      rutas_estimadas: n + 1,
      plan_interes: 'negocio',
      estado: 'nueva',
      motivo: null,
      cuenta,
    });
    this.solicitudes.push(
      solicitud(1, 'Camila Ficticia', 'Muebles del Valle (ficticia)', 'ninguna'),
      solicitud(2, 'Andrés Ficticio', 'Ropa al Día (ficticia)', 'confirmada'),
      solicitud(3, 'Rosa Ficticia', 'Electro Hogar (ficticia)', 'sin_confirmar'),
    );
  }

  private fila(e: Empresa): FilaEmpresa {
    return {
      suscripcion: this.objeto(e.id),
      nombre: e.nombre,
      creada_en: e.creada_en,
      admin_nombre: e.admin_nombre,
      admin_correo: e.admin_correo,
      usuarios: e.id === this.ctx.orgId ? this.ctx.usuarios() : e.usuarios,
      ultima_actividad: new Date(this.ctx.ahora()).toISOString(),
    };
  }

  private detalle(e: Empresa): DetalleEmpresa {
    return {
      ...this.fila(e),
      pagos: this.pagosDe(e.id),
      servicios: this.serviciosDe(e),
      eventos: this.eventos.filter((x) => x.org_id === e.id),
      precio_pactado: e.estado.precio_pactado,
      precio_pactado_hasta: e.estado.precio_pactado_hasta,
    };
  }

  private motivo(v: unknown): string {
    const m = texto(v);
    if (!m) throw error('El motivo es obligatorio', '22023');
    return m;
  }

  private ejecutar(nombre: string, args: Fila): unknown {
    const p = (args.p ?? {}) as Fila;
    switch (nombre) {
      case 'calcular_precio':
        return this.calculo(args);
      case 'plataforma_resumen': {
        const filas = this.empresas.map((e) => this.objeto(e.id));
        const cuantas = (x: EstadoSuscripcion) => filas.filter((f) => f.estado === x).length;
        const confirmados = this.pagos.filter((x) => x.estado === 'confirmado');
        return {
          organizaciones: {
            prueba: cuantas('prueba'),
            activa: cuantas('activa'),
            gracia: cuantas('gracia'),
            solo_lectura: cuantas('solo_lectura'),
            suspendida: cuantas('suspendida'),
          },
          solicitudes_nuevas: this.solicitudes.filter((s) => s.estado === 'nueva').length,
          pagos_por_confirmar: this.pagos.filter((x) => x.estado === 'reportado').length,
          en_linea_por_revisar: this.enLinea.filter((x) => x.estado === 'por_revisar').length,
          vencen_7_dias: filas.filter(
            (f) => (f.estado === 'prueba' || f.estado === 'activa') && f.dias_restantes <= 7,
          ).length,
          ingreso_mes: confirmados.reduce((s, x) => s + x.monto, 0),
          mensual_recurrente: confirmados.reduce(
            (s, x) => s + Math.floor(x.monto / (x.ciclo === 'anual' ? 12 : 1)),
            0,
          ),
        };
      }
      case 'plataforma_organizaciones': {
        const q = texto(args.p_busqueda).toLowerCase();
        const limite = Number(args.p_limite ?? 50);
        const todas = this.empresas.filter(
          (e) =>
            (!args.p_estado || this.objeto(e.id).estado === args.p_estado) &&
            (!q || `${e.nombre} ${e.admin_nombre} ${e.admin_correo}`.toLowerCase().includes(q)),
        );
        const inicio = args.p_despues ? todas.findIndex((e) => e.id === args.p_despues) + 1 : 0;
        const pagina = todas.slice(inicio, inicio + limite);
        return {
          filas: pagina.map((e) => this.fila(e)),
          siguiente: inicio + limite < todas.length ? pagina[pagina.length - 1]!.id : null,
        };
      }
      case 'plataforma_organizacion':
        return this.detalle(this.empresa(args.p_org_id));
      case 'plataforma_pagos':
        return this.pagos
          .filter((x) => !args.p_estado || x.estado === args.p_estado)
          .map((x) => ({ ...this.pagoPublico(x), org_nombre: this.empresa(x.org_id).nombre }))
          .reverse();
      case 'plataforma_en_linea':
        return this.enLinea
          .filter((x) => !args.p_estado || x.estado === args.p_estado)
          .map((x) => ({ ...x, org_nombre: this.empresa(x.org_id).nombre }))
          .reverse();
      case 'plataforma_cerrar_en_linea': {
        const nota = texto(args.p_nota);
        if (!nota) throw error('La nota es obligatoria', '22023');
        const i = this.enLinea.find((x) => x.referencia === args.p_referencia);
        if (!i || i.estado !== 'por_revisar') {
          throw error('Solo se cierra un pago por revisar', '55000');
        }
        i.estado = 'cerrado';
        i.nota_cierre = nota;
        this.evento('cerrar_en_linea', i.org_id, { nota });
        return null;
      }
      case 'plataforma_registrar_pago': {
        const id = texto(p.id);
        if (this.pagos.some((x) => x.id === id)) return id;
        const monto = Number(p.monto);
        if (!Number.isInteger(monto) || monto < 0) throw error('Monto no valido', '22023');
        if (!texto(p.medio)) throw error('Indica el medio de pago', '22023');
        const precio = this.precio(p.org_id, p.plan, p.ciclo, p.rutas_adicionales);
        if (monto !== precio.total && !texto(p.motivo)) {
          throw error(
            `El monto es distinto del calculado (${precio.total}): indica el motivo`,
            '22023',
          );
        }
        if (this.pagos.some((x) => x.org_id === p.org_id && x.estado === 'reportado')) {
          throw error(
            'La empresa tiene un pago por confirmar: confirmalo o rechazalo primero',
            '55000',
          );
        }
        const nuevo = this.nuevoPago(p, monto, precio);
        this.confirmar(nuevo);
        this.pagos.push(nuevo);
        this.evento('registrar_pago', nuevo.org_id, { monto });
        return id;
      }
      case 'plataforma_resolver_pago': {
        const x = this.pagos.find((y) => y.id === args.p_id);
        if (!x) throw error('Pago no encontrado', '22023');
        const accion = texto(args.p_accion);
        if (accion === 'anular') {
          if (x.estado !== 'confirmado') throw error('Solo se anula un pago confirmado', '55000');
          x.motivo = this.motivo(args.p_motivo);
          x.estado = 'anulado';
          if (x.anterior) this.empresa(x.org_id).estado = x.anterior;
        } else {
          if (x.estado !== 'reportado') throw error('El pago ya fue resuelto', '55000');
          if (accion === 'confirmar') this.confirmar(x);
          else {
            x.motivo = this.motivo(args.p_motivo);
            x.estado = 'rechazado';
            x.resuelto_en = new Date(this.ctx.ahora()).toISOString();
          }
        }
        this.evento(`${accion}_pago`, x.org_id, { motivo: x.motivo });
        return null;
      }
      case 'plataforma_ajustar_suscripcion': {
        const motivo = this.motivo(p.motivo);
        const e = this.empresa(p.org_id);
        const s = { ...e.estado };
        s.plan_codigo = texto(p.plan) || s.plan_codigo;
        s.rutas_adicionales = Number(p.rutas_adicionales ?? s.rutas_adicionales);
        s.vigente_hasta = texto(p.vigente_hasta) || s.vigente_hasta;
        if ('precio_pactado' in p || 'precio_pactado_hasta' in p) {
          s.precio_pactado = (p.precio_pactado as number | null) ?? null;
          s.precio_pactado_hasta = (p.precio_pactado_hasta as string | null) ?? null;
          if ((s.precio_pactado === null) !== (s.precio_pactado_hasta === null)) {
            throw error('El precio pactado necesita valor y fecha limite', '22023');
          }
          s.precio_pactado_plan = s.precio_pactado === null ? null : s.plan_codigo;
        }
        if (s.plan_codigo !== e.estado.plan_codigo) {
          s.rutas_plan = this.planes.find((x) => x.codigo === s.plan_codigo)!.rutas_incluidas;
        }
        e.estado = s;
        this.evento('ajustar_suscripcion', e.id, { motivo });
        return this.objeto(e.id);
      }
      case 'plataforma_suspender': {
        const motivo = this.motivo(args.p_motivo);
        const e = this.empresa(args.p_org_id);
        e.activa = !args.p_suspender;
        this.evento(args.p_suspender ? 'suspender' : 'reactivar', e.id, { motivo });
        return this.objeto(e.id);
      }
      case 'plataforma_planes':
        return [...this.planes].sort((a, b) => a.orden - b.orden);
      case 'plataforma_guardar_plan': {
        const codigo = texto(p.codigo);
        if (!/^[a-z0-9_]{2,30}$/.test(codigo)) throw error('Codigo de plan no valido', '22023');
        let actual = this.planes.find((x) => x.codigo === codigo);
        if (!actual) {
          actual = plan(codigo, '', '', 1, 0, null, this.planes.length + 1, { activo: true });
          this.planes.push(actual);
        }
        if (p.recomendado) this.planes.forEach((x) => (x.recomendado = false));
        Object.assign(actual, p);
        this.evento('guardar_plan', null, p);
        return { ...actual };
      }
      case 'plataforma_servicio':
        this.empresa(args.p_org_id).servicios.set(
          texto(args.p_codigo),
          args.p_estado as Servicio['estado'],
        );
        this.evento('servicio', texto(args.p_org_id), { estado: args.p_estado });
        return null;
      case 'plataforma_guardar_servicio': {
        const s = this.servicios.find((x) => x.codigo === p.codigo);
        if (s) Object.assign(s, p);
        return null;
      }
      case 'plataforma_solicitudes':
        return this.solicitudes.filter((s) => !args.p_estado || s.estado === args.p_estado);
      case 'plataforma_descartar_solicitud': {
        const motivo = this.motivo(args.p_motivo);
        const s = this.solicitudes.find((x) => x.id === args.p_id);
        if (!s || (s.estado !== 'nueva' && s.estado !== 'enlace_enviado')) {
          throw error('La solicitud no existe o ya fue resuelta', '55000');
        }
        s.estado = 'descartada';
        s.motivo = motivo;
        return null;
      }
      case 'plataforma_ajustes_ver':
        return this.ajustes;
      case 'plataforma_guardar_ajustes':
        this.ajustes = { ...this.ajustes, ...(p as Partial<Ajustes>) };
        return this.ajustes;
      default:
        throw new ErrorApi(404, `Función desconocida: ${nombre}`);
    }
  }

  readonly api: ApiPlataforma = {
    entrar: async (correo, contrasena) => {
      if (correo.trim().toLowerCase() !== CORREO_DEMO || contrasena !== CONTRASENA_DEMO) {
        throw new ErrorApi(401, 'credenciales', 'credenciales');
      }
      this.sesionPlataforma = true;
    },
    esAdmin: async () => this.sesionPlataforma && this.ctx.plataforma === true,
    rpc: async <T>(nombre: string, args: Fila = {}) => {
      if (!this.sesionPlataforma || !this.ctx.plataforma) throw sinPermiso();
      const soporte = this.ctx.soporte.rpcPlataforma(nombre, args);
      return structuredClone(soporte ? soporte.valor : this.ejecutar(nombre, args)) as T;
    },
    enlace: async (accion): Promise<Enlace> => {
      if (!this.sesionPlataforma || !this.ctx.plataforma) throw sinPermiso();
      this.contador += 1;
      const token = `demo-${this.contador}-ficticio`;
      if (accion.accion === 'enlace') {
        const s = this.solicitudes.find((x) => x.id === accion.solicitud_id);
        if (!s || (s.estado !== 'nueva' && s.estado !== 'enlace_enviado')) {
          throw new ErrorApi(409, 'no_aplica', 'no_aplica');
        }
        s.estado = 'enlace_enviado';
        return {
          token,
          correo: s.correo,
          vence: new Date(this.ctx.ahora() + 72 * 3_600_000).toISOString(),
        };
      }
      const e = this.empresa(accion.org_id);
      return {
        token,
        correo: e.admin_correo,
        vence: new Date(this.ctx.ahora() + 2 * 3_600_000).toISOString(),
      };
    },
    salir: async () => {
      this.sesionPlataforma = false;
    },
  };
}
