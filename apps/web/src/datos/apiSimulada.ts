import { asignarAbono, diasMora, rangoAging, sumarDias } from '@kuadra/dominio';
import { estadoCuentaDemo, exportarDemo, historialDemo, indicadoresDemo } from './reportesDemo';
import type { ContextoReportes, DatosDemo, PagoRep } from './reportesDemo';
import { CajaDemo } from './cajaDemo';
import type { Persona } from './admin';
import { AdminDemo } from './adminDemo';
import { crearCreditoDemo } from './creditosDemo';
import { SuscripcionDemo } from './suscripcionDemo';
import type { VarianteDemo } from './suscripcionDemo';
import type { ApiPagos, ResultadoSimulado } from './pagosEnLinea';
import type { ApiPlataforma } from './plataforma';
import type { CreditoDemo } from './creditosDemo';
import { SoporteDemo } from './soporteDemo';
import type { DatosSoporteDemo } from './soporteDemo';
import { DOMINIO_USUARIOS } from '../seguridad/cuenta';
import { ErrorApi } from './api';
import type { ApiKuadra } from './api';
import { hoyISO, relojSistema } from './reloj';
import type { Reloj } from './reloj';
import type {
  Cliente,
  ContextoOrg,
  Cuota,
  DescargaRuta,
  Organizacion,
  PlanVisitas,
  Rechazo,
  RespuestaPlan,
  RespuestaAcceso,
  Rol,
  TablaServidor,
  Tokens,
} from './tipos';

/**
 * API en memoria con DATOS FICTICIOS. Se usa en pruebas y en el modo demostración.
 * Credenciales de demostración: usuario `demo`, PIN `123456`.
 * Imita las reglas del servidor que importan al cliente: inserción idempotente por id,
 * índice único de referencias (23505) y asignación FIFO de abonos.
 */
export { USUARIO_DEMO, PIN_DEMO, CORREO_DEMO, CONTRASENA_DEMO } from './demo';
import { USUARIO_DEMO, PIN_DEMO, CORREO_DEMO, CONTRASENA_DEMO } from './demo';
import { bandejaDemo, ID_SESION_ANTERIOR, ID_SESION_CERRADA, sembrarBandeja } from './bandejaDemo';
import type { PagoServidor } from './bandejaDemo';
export { ID_SESION_ANTERIOR };
export const REFERENCIA_DUPLICADA_DEMO = { banco: 'Nequi', referencia: 'DUP-100' };

export interface OpcionesSimulada {
  clientes?: number;
  latenciaMs?: number;
  cajaAbierta?: boolean;
  rutas?: number;
  reloj?: Reloj;
  config?: Record<string, unknown>;
  /** Rol de la persona que entra. La demostración entra como administradora para ver todo. */
  rol?: Rol;
  /** Rutas ficticias adicionales en el panel de cajas. */
  panelCajas?: boolean;
  /** Los digitales a cuenta del cobrador de la bandeja son de una caja ya cerrada. */
  bandejaCajaCerrada?: boolean;
  /** Comprobantes ficticios pendientes de verificar (para la bandeja). */
  bandeja?: number;
  /** Jornada ya empezada: cobros de hoy y un cliente con dos créditos. */
  jornada?: boolean;
  /** Empresa recién creada: sin rutas, clientes, plantillas ni caja. */
  vacia?: boolean;
  /** Estado del plan (por defecto, prueba con varios días por delante). */
  suscripcion?: VarianteDemo;
  /** La cuenta de demostración también administra la plataforma. */
  plataforma?: boolean;
  /** Pago en línea simulado; sin esto se comporta como sin llaves (no se ofrece). */
  wompi?: 'activo' | 'pruebas';
}

/** Funciones que registran: en solo lectura el servidor las rechaza. */
const RPC_QUE_REGISTRAN = new Set([
  'anular_pago',
  'verificar_pago',
  'registrar_pago_oficina',
  'crear_credito',
  'renovar_credito',
  'guardar_plan_ruta',
  'fijar_ubicacion_cliente',
  'abrir_caja',
  'abrir_cajas_del_dia',
  'registrar_movimiento_caja',
  'confirmar_entrega',
  'precerrar_caja',
  'cerrar_caja',
  'cerrar_sesion_caja',
  'resolver_gasto',
  'registrar_abono_cobrador',
]);

type Fila = Record<string, unknown>;

/** El correo que viaja en un token simulado. */
function emailDe(token: string): string {
  try {
    return (JSON.parse(atob(token.split('.')[1] ?? '')) as { email: string }).email;
  } catch {
    return '';
  }
}

const idDet = (tipo: string, n: number) => `${tipo}-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const ID_ORG = idDet('0000a001', 1);
export const ID_PERFIL = idDet('0000a002', 1);
export const ID_SESION_CAJA = idDet('0000a003', 1);
export const idRuta = (n: number) => idDet('0000a004', n);

const NOMBRES = [
  'Tienda La Esquina',
  'Peluquería Estilo',
  'Frutas Don Jairo',
  'Miscelánea El Vecino',
  'Panadería Aurora',
  'Ferretería El Tornillo',
  'Papelería Mundo',
  'Droguería Central',
  'Cafetería Sol',
  'Zapatería Paso Firme',
];
const PERSONAS = [
  'Ana Gómez',
  'Luis Pérez',
  'Marta Ríos',
  'Carlos Díaz',
  'Sofía Mora',
  'Jorge Peña',
];

/** Puntos ficticios repartidos por Bogotá; unos pocos quedan sin ubicación. */
function ubicacionFicticia(i: number): { lat: number | null; lng: number | null } {
  if (i === 3 || i === 7 || i === 8) return { lat: null, lng: null };
  // Rejilla desordenada (paso 17 sobre 48 celdas): el orden de la lista no es el del mapa.
  const celda = (i * 17) % 48;
  return {
    lat: Number((4.62 + Math.floor(celda / 6) * 0.006 + (i % 3) * 0.0004).toFixed(6)),
    lng: Number((-74.095 + (celda % 6) * 0.006 + (i % 5) * 0.0003).toFixed(6)),
  };
}

function normalizarRef(ref: string): string {
  return ref.replace(/[\s-]/g, '').toUpperCase();
}

export class ApiSimulada implements ApiKuadra {
  /** Filas aceptadas, por tabla (sin duplicados por id). */
  readonly recibidos: Record<TablaServidor, Fila[]> = {
    pagos: [],
    gastos: [],
    novedades_cliente: [],
    clientes: [],
    movimientos_caja: [],
    precierre: [],
    plan_ruta: [],
    ubicacion_cliente: [],
  };
  /** Plan de visitas guardado por ruta. */
  private readonly planes = new Map<string, { plan: PlanVisitas; en: string }>();
  /** Historia ficticia que solo usan los reportes. */
  private historia!: DatosDemo;
  /** Registro de auditoría de las exportaciones. */
  readonly auditoriaExportar: Fila[] = [];
  /** Cuántas veces llegó cada `tabla:id` (aunque el servidor lo ignorara por duplicado). */
  readonly intentos = new Map<string, number>();
  readonly rpcLlamadas: Array<{ nombre: string; args: Record<string, unknown> }> = [];
  latenciaMs: number;
  cajaAbierta: boolean;

  private readonly reloj: Reloj;
  private readonly clientes: Cliente[] = [];
  private readonly creditos: CreditoDemo[] = [];
  private readonly cuotas: Cuota[] = [];
  private readonly cobros: PagoServidor[] = [];
  readonly pagos: Required<ApiPagos>;
  private readonly asignaciones = new Map<string, Array<{ cuotaId: string; monto: number }>>();
  private readonly org: Organizacion;
  private readonly cantidadRutas: number;
  private token: string | null = null;
  private revocadaEn: string | null = null;
  /** PIN de la cuenta de usuario en el «servidor» (no el del teléfono). */
  private pinCuenta = PIN_DEMO;
  /** Los tokens con número hasta este ya no sirven (cambio de PIN o sesiones cerradas). */
  private muertosHasta = 0;
  /** Para pruebas: como un teléfono sin señal. */
  sinRed = false;
  private fallosPendientes: number[] = [];
  private contadorTokens = 0;
  private intentosFallidos = 0;
  private readonly oyentes = new Set<(t: Tokens) => void>();
  private rol: Rol;
  /** Cajas, gastos, movimientos y cuenta del cobrador de la demostración. */
  readonly caja: CajaDemo;
  /** Rutas, personas, plantillas y reglas de la empresa. */
  readonly admin: AdminDemo;
  /** Acceso temporal de soporte. */
  private readonly soporte: SoporteDemo;
  /** Planes, suscripción y panel de plataforma. */
  readonly suscripcion: SuscripcionDemo;
  readonly plataforma: ApiPlataforma;
  /** Pago en línea de la demostración: nunca sale de la app. */
  readonly pagosEnLinea: { sembrar(referencia: string, resultado: ResultadoSimulado): void };
  /** Archivos del bucket: path -> contenido (o URL ya lista, en los ficticios). */
  readonly archivos = new Map<string, Blob | string>();

  private jornada = false;
  private nombrePerfil = 'Cobrador de demostración';

  constructor(opciones: OpcionesSimulada = {}) {
    this.latenciaMs = opciones.latenciaMs ?? 0;
    const vacia = opciones.vacia ?? false;
    this.cajaAbierta = opciones.cajaAbierta ?? true;
    this.reloj = opciones.reloj ?? relojSistema;
    this.cantidadRutas = opciones.rutas ?? 1;
    this.rol = opciones.rol ?? 'admin';
    this.org = {
      id: ID_ORG,
      nombre: 'Negocio de demostración (ficticio)',
      zona_horaria: 'America/Bogota',
      config: {
        demo: true,
        ventana_anulacion_min: 10,
        // Ficticio y no pagable. Quien trae su propio `qr_url` sustituye el QR de la demostración.
        ...(opciones.config && 'qr_url' in opciones.config
          ? {}
          : { qr_contenido: 'Demostración de Kuadra: este código no recibe pagos' }),
        llaves: [{ tipo: 'Bre-B', valor: '@negocio-demo (ficticia)' }],
        bancos: ['Nequi', 'Daviplata', 'Bancolombia', 'Bre-B'],
        minutos_por_visita: 12,
        ...opciones.config,
      },
    };
    this.caja = new CajaDemo({
      ahora: () => this.reloj.ahora(),
      hoy: () => this.hoy(),
      rol: () => this.rol,
      perfil: ID_PERFIL,
      config: () => this.org.config,
      pagosDe: (sesion) =>
        this.cobros
          .filter((p) => p.sesion_caja_id === sesion)
          .map((p) => ({
            monto: p.monto,
            metodo: p.metodo as 'efectivo' | 'digital',
            cuenta_destino: p.cuenta_destino as 'negocio' | 'cobrador' | null,
            anulado: !!p.anulado_en,
            rechazado: p.estado_verificacion === 'rechazado',
          })),
      digitalesPorVerificar: (sesion) => {
        const l = this.vigentes().filter(
          (p) => p.sesion_caja_id === sesion && p.estado_verificacion === 'por_verificar',
        );
        return { n: l.length, monto: l.reduce((s, p) => s + p.monto, 0) };
      },
    });
    this.soporte = new SoporteDemo({
      orgId: ID_ORG,
      orgNombre: this.org.nombre,
      ahora: () => this.reloj.ahora(),
      datos: () => this.datosSoporte(),
    });
    this.admin = new AdminDemo({
      soporte: this.soporte,
      pasar: () => this.pasar(),
      rol: () => this.rol,
      perfilId: ID_PERFIL,
      org: this.org,
      caja: this.caja,
      clientes: this.clientes,
      creditos: this.creditos,
      cambiarPinPropio: (actual, nuevo) => this.cambiarPinPropio(actual, nuevo),
      exigirVigente: () => this.suscripcion.exigirVigente(),
      exigirCupoRuta: () => this.suscripcion.exigirCupoRuta(),
    });
    this.suscripcion = new SuscripcionDemo({
      soporte: this.soporte,
      variante: opciones.suscripcion,
      plataforma: opciones.plataforma,
      orgId: ID_ORG,
      orgNombre: this.org.nombre,
      hoy: () => this.hoy(),
      ahora: () => this.reloj.ahora(),
      rutasActivas: () => this.admin.rutas.filter((r) => r.activa && !r.soloPanel).length,
      usuarios: () => this.admin.personas.filter((p) => p.activo).length,
    });
    this.plataforma = this.suscripcion.api;
    const pruebas = opciones.wompi === 'pruebas';
    this.pagos = {
      disponible: async () => {
        await this.pasar();
        return { disponible: !!opciones.wompi, pruebas };
      },
      crear: async (datos) => {
        await this.pasar();
        return { url: '', ...this.suscripcion.crearEnLinea({ ...datos }, pruebas) };
      },
      verificar: async ({ org_id, referencia }) => {
        await this.pasar();
        return { estado: this.suscripcion.estadoEnLinea(org_id, referencia).estado };
      },
      simular: async (referencia, resultado) =>
        this.suscripcion.resolverEnLinea(referencia, resultado),
    };
    this.pagosEnLinea = {
      sembrar: (referencia, resultado) => this.suscripcion.sembrarEnLinea(referencia, resultado),
    };
    this.jornada = !vacia && !!opciones.jornada;
    this.sembrar(vacia ? 0 : (opciones.clientes ?? 12));
    sembrarEmpresa(this.admin, this.rol, vacia);
    if (!vacia) this.sembrarRutas(opciones);
    if (opciones.bandeja) {
      for (const p of sembrarBandeja(
        opciones.bandeja,
        this.reloj.ahora(),
        this.clientes,
        this.creditos,
        this.archivos,
      )) {
        this.aplicarPagoServidor(
          opciones.bandejaCajaCerrada && p.cuenta_destino === 'cobrador'
            ? { ...p, sesion_caja_id: ID_SESION_CERRADA }
            : p,
        );
      }
      // Lo que entró a la cuenta del cobrador es de una jornada que ya cerró cuadrada.
      const digitales = this.cobros
        .filter((p) => p.sesion_caja_id === ID_SESION_CERRADA)
        .reduce((s, p) => s + p.monto, 0);
      const principal = this.caja.rutas[0];
      if (opciones.bandejaCajaCerrada && principal)
        this.caja.nuevaSesion(ID_SESION_CERRADA, principal, 50_000, {
          fecha: hoyISO(this.reloj.ahora() - 86_400_000, this.org.zona_horaria),
          estado: 'cerrada',
          declarado: 50_000 + digitales,
          contado: 50_000 + digitales,
          esperado: 50_000 + digitales,
          diferencia: 0,
          cerrada_en: new Date(this.reloj.ahora() - 3_600_000).toISOString(),
        });
    }
    if (this.jornada) this.sembrarJornada();
    this.historia = this.armarHistoria();
  }

  /** La demostración abierta cambia de perfil sin perder lo que ya se registró en los otros. */
  usarPerfil(rol: Exclude<Rol, 'bodeguero'>): void {
    this.rol = rol;
    this.nombrePerfil = `${NOMBRE_ROL[rol]} de demostración`;
    const persona = this.admin.personas.find((p) => p.perfil_id === ID_PERFIL);
    if (persona) Object.assign(persona, { rol, nombre: this.nombrePerfil });
    for (const r of this.caja.rutas) {
      if (r.cobrador?.id === ID_PERFIL) r.cobrador.nombre = this.nombrePerfil;
    }
  }

  /** Una jornada ya empezada: cobros de hoy y un cliente con dos créditos. */
  private sembrarJornada(): void {
    const con2 = this.creditos[1];
    if (con2) {
      const segundo = idDet('0000d001', 901);
      this.creditos.push({ ...con2, id: segundo, capital: 50_000, total: 60_000, num_cuotas: 12 });
      for (let k = 1; k <= 12; k += 1) {
        this.cuotas.push({
          id: idDet('0000e001', 90_000 + k),
          credito_id: segundo,
          numero: k,
          vencimiento: sumarDias(this.hoy(), k - 4),
          valor: 5000,
          pagado: k <= 3 ? 5000 : 0,
        });
      }
    }
    // Desde el final de la lista: los primeros clientes quedan por cobrar.
    const alDia = this.creditos.slice(-16, -1).filter((_, i) => i % 2 === 0);
    alDia.forEach((c, i) => {
      const digital = i % 4 === 3;
      const en = new Date(this.reloj.ahora() - (alDia.length - i) * 11 * 60_000).toISOString();
      this.aplicarPagoServidor({
        id: idDet('0000f500', i + 1),
        org_id: ID_ORG,
        credito_id: c.id,
        cliente_id: c.cliente_id,
        ruta_id: idRuta(1),
        metodo: digital ? 'digital' : 'efectivo',
        cuenta_destino: digital ? 'negocio' : null,
        monto: 5000 * ((i % 3) + 1),
        banco: digital ? 'Nequi' : null,
        referencia: digital ? `M7710${i}42` : null,
        estado_verificacion: digital ? 'por_verificar' : 'no_aplica',
        grupo_pago_id: idDet('0000f600', i + 1),
        sesion_caja_id: ID_SESION_CAJA,
        origen: 'campo',
        client_created_at: en,
        synced_at: en,
      });
    });
  }

  private sembrarRutas(opciones: OpcionesSimulada): void {
    for (let i = 1; i <= this.cantidadRutas; i += 1) {
      this.admin.agregarRuta({
        id: idRuta(i),
        nombre: i === 1 ? 'Ruta Centro (ficticia)' : `Ruta ${i} (ficticia)`,
        cobrador_id: ID_PERFIL,
        activa: true,
      });
    }
    const principal = this.caja.rutas[0]!;
    if (this.cajaAbierta) this.caja.nuevaSesion(ID_SESION_CAJA, principal, 50_000);
    if (opciones.panelCajas === false) return;
    this.caja.sembrarPanel(idRuta);
    for (const r of this.caja.rutas.slice(this.cantidadRutas)) {
      this.admin.rutas.push({
        id: r.id,
        nombre: r.nombre,
        cobrador_id: r.cobrador?.id ?? null,
        activa: true,
        soloPanel: true,
      });
      if (r.cobrador) {
        const usuario = `cobrador.${r.id.slice(-1)}`;
        this.admin.personas.push(personaDemo(r.cobrador.id, usuario, r.cobrador.nombre));
      }
    }
    for (const g of this.caja.gastos) {
      if (g.foto_recibo_path) this.archivos.set(g.foto_recibo_path, '/demo-qr.svg');
    }
  }

  // ----------------------------------------------------------------- reportes
  private armarHistoria(): DatosDemo {
    const hoy = this.hoy();
    const h = historialDemo(hoy, this.clientes, this.caja.rutas);
    // Lo que las cuotas traen pagado sin un pago detrás: se le inventa su pago, en días pasados.
    const conPago = new Map<string, number>();
    for (const p of this.vigentes()) {
      for (const a of this.asignaciones.get(p.id) ?? []) {
        conPago.set(a.cuotaId, (conPago.get(a.cuotaId) ?? 0) + a.monto);
      }
    }
    const creditos = new Map(this.creditos.map((c) => [c.id, c]));
    let n = 0;
    for (const q of this.cuotas) {
      const monto = q.pagado - (conPago.get(q.id) ?? 0);
      const credito = creditos.get(q.credito_id);
      if (monto <= 0 || !credito) continue;
      n += 1;
      const fecha = q.vencimiento < hoy ? q.vencimiento : sumarDias(hoy, -1);
      h.pagos.push({
        id: idDet('0000f400', n),
        credito_id: q.credito_id,
        cliente_id: credito.cliente_id,
        ruta_id: idRuta(1),
        fecha,
        instante: `${fecha}T16:00:00.000Z`,
        metodo: 'efectivo',
        cuenta_destino: null,
        banco: null,
        referencia: null,
        monto,
        verificacion: 'no_aplica',
        anulado: false,
        motivo: null,
        origen: 'campo',
      });
    }
    return h;
  }

  private contextoReportes(): ContextoReportes {
    const h = this.historia;
    const sesiones = new Map(this.caja.sesiones.map((s) => [s.id, s.fecha]));
    const pagos: PagoRep[] = this.cobros.map((p) => {
      const instantes = [p.client_created_at, p.synced_at]
        .filter(Boolean)
        .map((x) => Date.parse(String(x)));
      const instante = new Date(
        instantes.length ? Math.min(...instantes) : this.reloj.ahora(),
      ).toISOString();
      return {
        id: p.id,
        credito_id: p.credito_id,
        cliente_id: String(p.cliente_id),
        ruta_id: String(p.ruta_id),
        fecha:
          sesiones.get(String(p.sesion_caja_id)) ??
          hoyISO(Date.parse(instante), this.org.zona_horaria),
        instante,
        metodo: String(p.metodo),
        cuenta_destino: (p.cuenta_destino as string | null) ?? null,
        banco: p.banco ?? null,
        referencia: p.referencia ?? null,
        monto: p.monto,
        verificacion: p.estado_verificacion ?? 'no_aplica',
        anulado: !!p.anulado_en,
        motivo: (p.motivo_rechazo as string | undefined) ?? null,
        origen: String(p.origen ?? 'campo'),
      };
    });
    return {
      orgId: ID_ORG,
      orgNombre: this.org.nombre,
      zona: this.org.zona_horaria,
      rol: this.rol,
      hoy: this.hoy(),
      ahora: new Date(this.reloj.ahora()).toISOString(),
      diasGracia: Number(this.org.config.dias_gracia ?? 0),
      caja: this.caja,
      clientes: [...this.clientes, ...h.clientes],
      creditos: [
        ...this.creditos.map((c) => {
          const primera = this.cuotasDe(c.id)[0];
          return {
            id: c.id,
            cliente_id: c.cliente_id,
            ruta_id: c.ruta_id ?? idRuta(1),
            fecha_inicio:
              c.fecha_inicio ?? (primera ? sumarDias(primera.vencimiento, -1) : this.hoy()),
            capital: c.capital ?? 0,
            total: c.total ?? 0,
          };
        }),
        ...h.creditos,
      ],
      cuotas: [...this.cuotas, ...h.cuotas],
      pagos: [...h.pagos, ...pagos],
      gastos: [
        ...h.gastos,
        ...this.caja.gastos.map((g) => {
          const sesion = this.caja.sesiones.find((s) => s.id === g.sesion_caja_id);
          return {
            id: g.id,
            ruta_id: sesion?.ruta_id ?? idRuta(1),
            fecha: sesion?.fecha ?? this.hoy(),
            categoria: g.categoria,
            monto: g.monto,
            nota: g.nota,
            estado: g.rechazado
              ? ('rechazado' as const)
              : g.requiere_aprobacion && !g.aprobado_en
                ? ('por_aprobar' as const)
                : ('aprobado' as const),
          };
        }),
      ],
    };
  }

  // ---------------------------------------------------------------- semilla
  private hoy(): string {
    return hoyISO(this.reloj.ahora(), this.org.zona_horaria);
  }

  private sembrar(n: number): void {
    const hoy = this.hoy();
    for (let i = 0; i < n; i += 1) {
      const cid = idDet('0000c001', i + 1);
      const vuelta = Math.floor(i / NOMBRES.length);
      const negocio = this.jornada
        ? `${NOMBRES[i % NOMBRES.length]} ${SEDES[vuelta % SEDES.length]}`
        : `${NOMBRES[i % NOMBRES.length]} ${vuelta + 1}`;
      this.clientes.push({
        id: cid,
        org_id: ID_ORG,
        ruta_id: idRuta(1),
        nombre: PERSONAS[i % PERSONAS.length] ?? 'Persona',
        apodo: negocio,
        documento: String(1_000_000_000 + i * 37),
        telefono: String(3_000_000_000 + i * 13),
        direccion: `Calle ${10 + (i % 80)} # ${i % 30}-${(i * 7) % 90} (ficticia)`,
        ...ubicacionFicticia(i),
        calificacion: 'B',
        bloqueado: false,
      });
      const creditoId = idDet('0000d001', i + 1);
      const pagadas = [9, 10, 6, 0][i % 4] ?? 0;
      this.creditos.push({
        id: creditoId,
        org_id: ID_ORG,
        cliente_id: cid,
        ruta_id: idRuta(1),
        capital: 100_000,
        total: 120_000,
        num_cuotas: 24,
      });
      for (let k = 1; k <= 24; k += 1) {
        const parcial = i % 5 === 0 && k === pagadas + 1 ? 2000 : 0;
        const pagado = k <= pagadas ? 5000 : parcial;
        this.cuotas.push({
          id: idDet('0000e001', i * 100 + k),
          credito_id: creditoId,
          numero: k,
          vencimiento: sumarDias(hoy, k - 10),
          valor: 5000,
          pagado,
        });
      }
    }
    // Un pago digital ya registrado: sirve para probar el rechazo por referencia duplicada.
    const credito = this.creditos[Math.min(2, this.creditos.length - 1)];
    if (credito) {
      this.aplicarPagoServidor({
        id: idDet('0000f001', 1),
        org_id: ID_ORG,
        credito_id: credito.id,
        cliente_id: credito.cliente_id,
        ruta_id: idRuta(1),
        metodo: 'digital',
        cuenta_destino: 'negocio',
        monto: this.jornada ? 5000 : 1000,
        banco: REFERENCIA_DUPLICADA_DEMO.banco,
        referencia: REFERENCIA_DUPLICADA_DEMO.referencia,
        estado_verificacion: 'por_verificar',
        grupo_pago_id: idDet('0000f002', 1),
        sesion_caja_id: ID_SESION_CAJA,
        ...(this.jornada
          ? { client_created_at: new Date(this.reloj.ahora() - 100 * 60_000).toISOString() }
          : {}),
        synced_at: new Date(this.reloj.ahora() - 60_000).toISOString(),
      });
    }
  }

  private cuotasDe(creditoId: string): Cuota[] {
    return this.cuotas.filter((c) => c.credito_id === creditoId);
  }

  private aplicarPagoServidor(fila: Fila): void {
    const pago = fila as PagoServidor;
    const { asignaciones } = asignarAbono(this.cuotasDe(pago.credito_id), pago.monto);
    for (const a of asignaciones) {
      const c = this.cuotas.find((x) => x.id === a.cuotaId);
      if (c) c.pagado += a.monto;
    }
    this.asignaciones.set(pago.id, asignaciones);
    this.cobros.push(pago);
  }

  private vigentes(): PagoServidor[] {
    return this.cobros.filter((p) => !p.anulado_en && p.estado_verificacion !== 'rechazado');
  }

  /** Lo que se puede consultar con un permiso de soporte: sin documento, teléfono ni dirección. */
  private datosSoporte(): DatosSoporteDemo {
    const persona = (id: string | null) =>
      this.admin.personas.find((p) => p.perfil_id === id)?.nombre ?? null;
    return {
      rutas: this.admin.rutas.map((r) => ({
        id: r.id,
        nombre: r.nombre,
        activa: r.activa,
        cobrador: persona(r.cobrador_id),
      })),
      personas: this.admin.personas.map((p) => ({
        nombre: p.nombre,
        usuario: p.usuario,
        rol: p.rol,
        activo: p.activo,
      })),
      clientes: this.clientes.map((c) => ({
        id: c.id,
        ruta_id: c.ruta_id,
        nombre: c.nombre,
        apodo: c.apodo,
        bloqueado: c.bloqueado ?? false,
      })),
      creditos: this.creditos.map((c) => ({
        id: c.id,
        cliente_id: c.cliente_id,
        estado: (c as { estado?: string }).estado ?? 'activo',
        fecha_inicio: c.fecha_inicio ?? this.hoy(),
      })),
      cuotas: this.cuotas,
      pagos: this.cobros.map((p) => ({
        credito_id: p.credito_id,
        monto: p.monto,
        metodo: String(p.metodo),
        estado: p.anulado_en
          ? 'anulado'
          : p.estado_verificacion === 'no_aplica' || !p.estado_verificacion
            ? 'vigente'
            : p.estado_verificacion,
        fecha: String(p.client_created_at ?? new Date(this.reloj.ahora()).toISOString()),
      })),
      cajas: this.caja.sesiones.map((s) => ({
        ruta: this.caja.rutas.find((r) => r.id === s.ruta_id)?.nombre ?? 'Ruta',
        fecha: s.fecha,
        estado: s.estado,
        base_inicial: s.base_inicial,
        efectivo_esperado: s.esperado,
        efectivo_contado: s.contado,
        diferencia: s.diferencia,
      })),
    };
  }

  private revertir(pago: PagoServidor): void {
    for (const a of this.asignaciones.get(pago.id) ?? []) {
      const c = this.cuotas.find((x) => x.id === a.cuotaId);
      if (c) c.pagado -= a.monto;
    }
  }

  /** Como el servidor: una referencia solo se repite entre créditos de un mismo cobro. */
  private referenciaUsada(banco: unknown, referencia: unknown, parte?: Fila): boolean {
    const ref = typeof referencia === 'string' ? normalizarRef(referencia) : '';
    const de = (v: unknown) =>
      String(v ?? '')
        .trim()
        .toLowerCase();
    return (
      !!ref &&
      this.vigentes().some(
        (p) =>
          typeof p.referencia === 'string' &&
          normalizarRef(p.referencia) === ref &&
          de(p.banco) === de(banco) &&
          !(
            parte &&
            p.grupo_pago_id === parte.grupo_pago_id &&
            p.cliente_id === parte.cliente_id &&
            p.credito_id !== parte.credito_id &&
            p.client_created_at === parte.client_created_at &&
            p.origen === parte.origen
          ),
      )
    );
  }

  private novedades(desde: string | null) {
    const hoy = this.hoy();
    const despues = (v: unknown) => !desde || String(v) > desde;
    return {
      generado_en: new Date(this.reloj.ahora()).toISOString(),
      pagos_oficina: this.vigentes().filter(
        (p) =>
          p.origen === 'oficina' &&
          p.metodo !== 'compensacion' &&
          hoyISO(Date.parse(String(p.synced_at)), this.org.zona_horaria) === hoy &&
          despues(p.synced_at),
      ) as DescargaRuta['pagos_sesion'],
      rechazos: this.cobros
        .filter((p) => p.estado_verificacion === 'rechazado' && despues(p.verificado_en))
        .map((p): Rechazo => ({
          id: p.id,
          cliente_id: String(p.cliente_id),
          credito_id: p.credito_id,
          monto: p.monto,
          banco: p.banco ?? null,
          referencia: p.referencia ?? null,
          motivo: String(p.motivo_rechazo),
          rechazado_en: String(p.verificado_en),
          client_created_at: (p.client_created_at as string | undefined) ?? null,
        })),
    };
  }

  private verificarPago(args: Record<string, unknown>): null {
    if (this.rol !== 'admin' && this.rol !== 'supervisor') {
      throw new ErrorApi(403, 'Pago no encontrado o sin permiso', '42501');
    }
    const pago = this.cobros.find((p) => p.id === args.p_pago_id);
    if (!pago) throw new ErrorApi(403, 'Pago no encontrado o sin permiso', '42501');
    if (pago.estado_verificacion !== 'por_verificar' || pago.anulado_en) {
      throw new ErrorApi(400, 'El pago no esta pendiente de verificacion', '55000');
    }
    const motivo = String(args.p_motivo ?? '').trim();
    if (!args.p_aprobar && !motivo) {
      throw new ErrorApi(400, 'El motivo de rechazo es obligatorio', '22023');
    }
    const propuesto = args.p_aprobar ? 0 : this.propuestaDe(pago).reintegro;
    const confirmado = args.p_reintegro as number | undefined;
    if (propuesto > 0) {
      if (this.rol !== 'admin') {
        throw new ErrorApi(403, 'Este rechazo lo confirma un administrador: sin permiso', '42501');
      }
      if (confirmado === undefined) {
        throw new ErrorApi(
          400,
          'Confirma el reintegro al cobrador o elige sin movimiento',
          '22023',
        );
      }
      if (confirmado === 0 && !String(args.p_motivo_sin_reintegro ?? '').trim()) {
        throw new ErrorApi(400, 'Para no registrar el reintegro escribe el motivo', '22023');
      }
      if (confirmado !== 0 && confirmado !== propuesto) {
        throw new ErrorApi(400, 'La propuesta de reintegro cambió: revísala', 'P0001');
      }
    }
    pago.estado_verificacion = args.p_aprobar ? 'verificado' : 'rechazado';
    pago.verificado_en = new Date(this.reloj.ahora()).toISOString();
    if (!args.p_aprobar) {
      pago.motivo_rechazo = motivo;
      this.revertir(pago);
      if (propuesto > 0 && confirmado === propuesto) {
        this.caja.reintegrar(pago.sesion_caja_id, propuesto, motivo);
      }
    }
    return null;
  }

  private propuestaDe(pago: PagoServidor) {
    if (pago.cuenta_destino !== 'cobrador') return { aplica: false, reintegro: 0 };
    const cerrada = this.caja.sesiones.find((s) => s.id === pago.sesion_caja_id)?.cerrada_en;
    const previos = this.cobros
      .filter(
        (p) =>
          p.id !== pago.id &&
          p.sesion_caja_id === pago.sesion_caja_id &&
          p.cuenta_destino === 'cobrador' &&
          p.estado_verificacion === 'rechazado' &&
          String(p.verificado_en ?? '') >= String(cerrada),
      )
      .reduce((s, p) => s + p.monto, 0);
    return this.caja.propuesta(pago.sesion_caja_id, pago.monto, previos);
  }

  private pagoOficina(p: Fila): string {
    if (this.rol !== 'admin' && this.rol !== 'supervisor') {
      throw new ErrorApi(403, 'Credito no encontrado o sin permiso', '42501');
    }
    const id = String(p.id);
    if (this.cobros.some((x) => x.id === id)) return id;
    const credito = this.creditos.find((c) => c.id === p.credito_id);
    if (!credito) throw new ErrorApi(403, 'Credito no encontrado o sin permiso', '42501');
    const monto = Number(p.monto);
    const saldo = this.cuotasDe(credito.id).reduce((s, q) => s + (q.valor - q.pagado), 0);
    if (!Number.isInteger(monto) || monto <= 0 || monto > saldo) {
      throw new ErrorApi(400, 'El monto supera el saldo del credito', '22023');
    }
    const digital = p.metodo === 'digital';
    const grupo = String(p.grupo_pago_id ?? id);
    const previo = this.cobros.find(
      (x) =>
        x.grupo_pago_id === grupo && x.cliente_id === credito.cliente_id && x.origen === 'oficina',
    );
    const ahora = new Date(this.reloj.ahora()).toISOString();
    const creado = (previo?.client_created_at as string | undefined) ?? ahora;
    const parte = {
      grupo_pago_id: grupo,
      cliente_id: credito.cliente_id,
      credito_id: credito.id,
      client_created_at: creado,
      origen: 'oficina',
    };
    if (digital && this.referenciaUsada(p.banco, p.referencia, parte)) {
      throw new ErrorApi(409, 'duplicate key "pagos_referencia_uq"', '23505');
    }
    this.aplicarPagoServidor({
      ...p,
      id,
      credito_id: credito.id,
      cliente_id: credito.cliente_id,
      ruta_id: credito.ruta_id,
      monto,
      origen: 'oficina',
      sesion_caja_id: null,
      cobrador_id: null,
      cuenta_destino: digital ? 'negocio' : null,
      estado_verificacion: digital ? 'verificado' : 'no_aplica',
      grupo_pago_id: grupo,
      client_created_at: creado,
      synced_at: ahora,
    });
    return id;
  }

  // ----------------------------------------------------------------- créditos
  private creditoNuevo(p: Fila, renovacion: boolean): string {
    return crearCreditoDemo(
      {
        rol: this.rol,
        perfilId: ID_PERFIL,
        org: this.org,
        clientes: this.clientes,
        creditos: this.creditos,
        cuotas: this.cuotas,
        personas: this.admin.personas,
        plantillas: this.admin.plantillas,
        rutas: this.admin.rutas,
        caja: this.caja,
        compensar: (anterior, monto) => {
          const ahora = new Date(this.reloj.ahora()).toISOString();
          const id = `${String(p.id)}-comp`;
          this.aplicarPagoServidor({
            id,
            org_id: ID_ORG,
            credito_id: anterior.id,
            cliente_id: anterior.cliente_id,
            ruta_id: anterior.ruta_id,
            metodo: 'compensacion',
            cuenta_destino: null,
            monto,
            origen: 'oficina',
            sesion_caja_id: null,
            estado_verificacion: 'no_aplica',
            grupo_pago_id: id,
            client_created_at: ahora,
            synced_at: ahora,
          });
        },
      },
      p,
      renovacion,
    );
  }

  // ------------------------------------------------------------- mapa y ruta
  private guardarPlan(p: Fila): RespuestaPlan {
    const ids = new Set(this.clientes.map((c) => c.id));
    const propios = (lista: string[]) => lista.filter((id) => ids.has(id));
    const plan = structuredClone(p.plan as PlanVisitas);
    plan.orden = propios(plan.orden);
    if (plan.seleccion) {
      plan.seleccion.incluidos = propios(plan.seleccion.incluidos);
      plan.seleccion.excluidos = propios(plan.seleccion.excluidos);
    }
    const en = new Date(
      Math.min(Date.parse(String(p.cliente_en)), this.reloj.ahora()),
    ).toISOString();
    const rutaId = String(p.ruta_id);
    const actual = this.planes.get(rutaId);
    if (actual && actual.en > en) {
      return { guardado: false, plan: actual.plan, plan_actualizado_en: actual.en };
    }
    this.planes.set(rutaId, { plan, en });
    this.recibidos.plan_ruta.push(structuredClone(p));
    return { guardado: true, plan: structuredClone(plan), plan_actualizado_en: en };
  }

  private fijarUbicacion(args: Record<string, unknown>): null {
    const c = this.clientes.find((x) => x.id === args.p_cliente_id);
    if (!c) throw new ErrorApi(403, 'Cliente no disponible', '42501');
    const lat = Number(args.p_lat);
    const lng = Number(args.p_lng);
    if (c.lat === lat && c.lng === lng) return null;
    if (this.rol === 'cobrador' && (c.lat !== null || c.lng !== null)) {
      throw new ErrorApi(403, 'El cliente ya tiene ubicacion', '42501');
    }
    c.lat = lat;
    c.lng = lng;
    this.recibidos.ubicacion_cliente.push(structuredClone(args));
    return null;
  }

  // ------------------------------------------------------ control para pruebas
  /** Hace fallar las próximas `n` llamadas de datos con ese estado HTTP (0 = sin red). */
  fallarProximas(n: number, estado = 0): void {
    this.fallosPendientes = Array.from({ length: n }, () => estado);
  }

  /** Cierra las sesiones (celular perdido): mueren y el perfil trae sesiones_revocadas_en. */
  revocarSesion(): void {
    this.revocadaEn = new Date(this.reloj.ahora()).toISOString();
    this.muertosHasta = this.contadorTokens;
  }

  /** El administrador pone otro PIN: mueren las sesiones, sin marcarlas como revocadas. */
  administradorCambiaPin(pin: string): void {
    this.pinCuenta = pin;
    this.muertosHasta = this.contadorTokens;
    this.intentosFallidos = 0;
  }

  private cambiarPinPropio(actual: string, nuevo: string): void {
    if (this.intentosFallidos >= 5) {
      throw new ErrorApi(423, 'Acceso bloqueado temporalmente', 'bloqueado');
    }
    if (actual !== this.pinCuenta) {
      this.intentosFallidos += 1;
      throw new ErrorApi(401, 'El PIN actual es incorrecto.', 'credenciales');
    }
    this.administradorCambiaPin(nuevo);
  }

  private muerto(token: string): boolean {
    return Number(/^sim-a-(\d+)/.exec(token)?.[1] ?? Infinity) <= this.muertosHasta;
  }

  private exigirRed(): void {
    if (this.sinRed) throw new ErrorApi(0, 'Sin conexión (simulada)');
  }

  async sesionRevocada(perfilId: string, inicio: string): Promise<boolean> {
    this.exigirRed();
    return perfilId === ID_PERFIL && !!this.revocadaEn && this.revocadaEn > inicio;
  }

  /** Cuántas veces llegó una fila (tabla + id). */
  veces(tabla: TablaServidor, id: string): number {
    return this.intentos.get(`${tabla}:${id}`) ?? 0;
  }

  resumen() {
    return {
      pagos: this.recibidos.pagos.map((p) => ({
        id: String(p.id),
        metodo: p.metodo,
        monto: p.monto,
        referencia: p.referencia ?? null,
        intentos: this.veces('pagos', String(p.id)),
      })),
      gastos: this.recibidos.gastos.length,
      novedades: this.recibidos.novedades_cliente.length,
      clientes: this.recibidos.clientes.length,
      intentos: Object.fromEntries(this.intentos),
    };
  }

  // ------------------------------------------------------------------ interno
  private async pasar(): Promise<void> {
    if (this.latenciaMs > 0) await new Promise((r) => setTimeout(r, this.latenciaMs));
    this.exigirRed();
    if (!this.token) throw new ErrorApi(401, 'No autenticado');
    if (this.muerto(this.token)) throw new ErrorApi(401, 'Sesión cerrada');
    const fallo = this.fallosPendientes.shift();
    if (fallo !== undefined) {
      throw new ErrorApi(fallo, fallo === 0 ? 'Sin conexión (simulada)' : 'Falla simulada');
    }
  }

  // --------------------------------------------------------------- ApiKuadra
  async acceso(usuario: string, pin: string): Promise<RespuestaAcceso> {
    if (this.latenciaMs > 0) await new Promise((r) => setTimeout(r, this.latenciaMs));
    this.exigirRed();
    if (this.fallosPendientes.length) {
      const e = this.fallosPendientes.shift() ?? 0;
      throw new ErrorApi(e, 'Falla simulada');
    }
    if (this.intentosFallidos >= 5) {
      throw new ErrorApi(423, 'bloqueado', 'bloqueado', {
        hasta: new Date(this.reloj.ahora() + 15 * 60_000).toISOString(),
      });
    }
    if (usuario !== USUARIO_DEMO || pin !== this.pinCuenta) {
      this.intentosFallidos += 1;
      throw new ErrorApi(401, 'credenciales', 'credenciales');
    }
    this.intentosFallidos = 0;
    const t = this.nuevosTokens(`u-${ID_PERFIL}@${DOMINIO_USUARIOS}`);
    this.token = t.access_token;
    return {
      ...t,
      perfil: { id: ID_PERFIL, usuario: USUARIO_DEMO, nombre: this.nombrePerfil },
    };
  }

  async accesoCorreo(correo: string, contrasena: string): Promise<RespuestaAcceso> {
    this.exigirRed();
    if (correo.trim().toLowerCase() !== CORREO_DEMO || contrasena !== CONTRASENA_DEMO) {
      throw new ErrorApi(401, 'credenciales', 'credenciales');
    }
    const t = this.nuevosTokens(CORREO_DEMO);
    this.token = t.access_token;
    return {
      ...t,
      perfil: { id: ID_PERFIL, usuario: 'admin.demo', nombre: 'Dueña de demostración' },
    };
  }

  async subirArchivo(path: string, archivo: Blob): Promise<void> {
    await this.pasar();
    if (!this.archivos.has(path)) this.archivos.set(path, archivo);
  }

  async urlArchivo(path: string): Promise<string> {
    await this.pasar();
    const a = this.archivos.get(path);
    if (a === undefined) throw new ErrorApi(404, 'Archivo no disponible');
    return typeof a === 'string' ? a : URL.createObjectURL(a);
  }

  /** Como un JWT: el claim `email` distingue la clase de cuenta. */
  private nuevosTokens(email: string): Tokens {
    this.contadorTokens += 1;
    return {
      access_token: `sim-a-${this.contadorTokens}.${btoa(JSON.stringify({ email }))}.sim`,
      refresh_token: `sim-r-${this.contadorTokens}`,
      expires_at: Math.floor(this.reloj.ahora() / 1000) + 3600,
    };
  }

  async establecerSesion(tokens: Tokens): Promise<void> {
    this.exigirRed();
    if (!tokens.access_token.startsWith('sim-')) throw new ErrorApi(401, 'Sesión inválida');
    if (this.muerto(tokens.access_token)) throw new ErrorApi(400, 'Auth session missing');
    this.token = tokens.access_token;
  }

  alCambiarTokens(cb: (t: Tokens) => void): () => void {
    this.oyentes.add(cb);
    return () => this.oyentes.delete(cb);
  }

  async refrescarSesion(): Promise<Tokens | null> {
    this.exigirRed();
    if (!this.token || this.muerto(this.token)) return null;
    const t = this.nuevosTokens(emailDe(this.token));
    this.token = t.access_token;
    this.oyentes.forEach((cb) => cb(t));
    return t;
  }

  async cerrarSesion(): Promise<void> {
    this.token = null;
  }

  async mis_contextos(): Promise<ContextoOrg[]> {
    await this.pasar();
    return [
      {
        org_id: ID_ORG,
        org_nombre: this.org.nombre,
        rol: this.rol,
        config: structuredClone(this.org.config),
        suscripcion: this.suscripcion.objeto(),
        rutas: this.admin.rutas
          .filter(
            (r) =>
              r.activa && !r.soloPanel && (this.rol !== 'cobrador' || r.cobrador_id === ID_PERFIL),
          )
          .map((r) => ({ id: r.id, nombre: r.nombre, cobrador_id: r.cobrador_id })),
      },
    ];
  }

  async descargar_ruta(rutaId: string): Promise<DescargaRuta> {
    await this.pasar();
    const ruta = this.admin.rutas.find((r) => r.id === rutaId);
    if (!ruta) throw new ErrorApi(403, 'Ruta no disponible', '42501');
    const creditos = this.creditos
      .filter((c) => c.ruta_id === rutaId && (c.estado ?? 'activo') === 'activo')
      .map(({ solicitud, ...c }) => {
        void solicitud; // uso interno: no viaja al teléfono
        const cuotas = this.cuotasDe(c.id);
        const saldo = cuotas.reduce((s, q) => s + (q.valor - q.pagado), 0);
        const dias = diasMora(cuotas, this.hoy(), 0);
        return { ...c, saldo, dias_mora: dias, rango_aging: rangoAging(dias) };
      });
    const idsConSaldo = new Set(creditos.filter((c) => (c.saldo ?? 0) > 0).map((c) => c.id));
    const sesionId =
      rutaId === idRuta(1)
        ? ID_SESION_CAJA
        : (this.caja.sesiones.find((s) => s.ruta_id === rutaId && s.fecha === this.hoy())?.id ??
          '');
    const plan = this.planes.get(rutaId);
    const novedades = this.novedades(null);
    return structuredClone({
      generado_en: new Date(this.reloj.ahora()).toISOString(),
      suscripcion: this.suscripcion.objeto(),
      perfil: { id: ID_PERFIL, sesiones_revocadas_en: this.revocadaEn },
      ruta: {
        id: rutaId,
        nombre: ruta.nombre,
        cobrador_id: ruta.cobrador_id,
        plan_visitas: plan?.plan ?? null,
        plan_actualizado_en: plan?.en ?? null,
      },
      org: this.org,
      sesion_abierta: this.cajaAbierta ? this.caja.sesionAbierta(sesionId) : null,
      sesion_cerrada: this.caja.sesionCerrada(sesionId),
      movimientos_sesion: this.caja.movimientos.filter((m) => m.sesion_caja_id === sesionId),
      gastos_sesion: this.caja.gastos.filter((g) => g.sesion_caja_id === sesionId),
      tope_gasto: this.caja.tope(),
      clientes: this.clientes.filter((c) => c.ruta_id === rutaId),
      creditos: creditos.filter((c) => idsConSaldo.has(c.id)),
      cuotas: this.cuotas.filter((c) => c.valor - c.pagado > 0 && idsConSaldo.has(c.credito_id)),
      plantillas: this.admin.plantillas.filter((p) => p.activa).map((p) => ({ ...p })),
      pagos_sesion: (this.cajaAbierta
        ? this.cobros.filter((x) => x.sesion_caja_id === sesionId && !x.anulado_en)
        : []) as DescargaRuta['pagos_sesion'],
      pagos_oficina: novedades.pagos_oficina.filter((p) => (p as Fila).ruta_id === rutaId),
      rechazos: novedades.rechazos,
    });
  }

  async insertar(tabla: TablaServidor, filas: Fila[]): Promise<void> {
    await this.pasar();
    for (const fila of filas) {
      const id = String(fila.id);
      const clave = `${tabla}:${id}`;
      this.intentos.set(clave, (this.intentos.get(clave) ?? 0) + 1);
      if (this.recibidos[tabla].some((f) => f.id === id)) continue; // ignore-duplicates
      this.suscripcion.exigirVigente();
      if (tabla === 'pagos') this.validarPago(fila);
      if (tabla === 'gastos') this.caja.gastoRecibido(fila);
      this.recibidos[tabla].push(structuredClone(fila));
      // El cliente nuevo queda en el servidor: vuelve en la siguiente descarga.
      if (tabla === 'clientes') {
        this.clientes.push({
          calificacion: 'B',
          bloqueado: false,
          cupo: 0,
          ...(structuredClone(fila) as unknown as Cliente),
        });
      }
      if (tabla === 'pagos') {
        this.aplicarPagoServidor({
          ...structuredClone(fila),
          synced_at: new Date(this.reloj.ahora()).toISOString(),
        });
      }
    }
  }

  private validarPago(fila: Fila): void {
    this.caja.validarRegistro(fila.sesion_caja_id, fila.client_created_at);
    const monto = Number(fila.monto);
    if (!Number.isInteger(monto) || monto <= 0) {
      throw new ErrorApi(400, 'monto inválido', '23514');
    }
    if (!this.creditos.some((c) => c.id === fila.credito_id)) {
      throw new ErrorApi(409, 'crédito inexistente', '23503');
    }
    if (this.referenciaUsada(fila.banco, fila.referencia, fila)) {
      throw new ErrorApi(
        409,
        'duplicate key value violates unique constraint "pagos_referencia_uq"',
        '23505',
      );
    }
  }

  async rpc(nombre: string, args: Record<string, unknown>): Promise<unknown> {
    this.rpcLlamadas.push({ nombre, args });
    if (nombre === 'mis_contextos') return this.mis_contextos();
    if (nombre === 'descargar_ruta') return this.descargar_ruta(String(args.p_ruta_id));
    await this.pasar();
    const plan = this.suscripcion.rpcEmpresa(nombre, args, this.rol === 'admin');
    if (plan) return plan.valor;
    if (RPC_QUE_REGISTRAN.has(nombre)) this.suscripcion.exigirVigente();
    if (nombre === 'anular_pago') {
      const pago = this.cobros.find((p) => p.id === args.p_pago_id);
      if (!pago) throw new ErrorApi(403, 'Pago no encontrado o sin permiso', '42501');
      if (pago.anulado_en) throw new ErrorApi(400, 'El pago ya está anulado', '22023');
      if (!String(args.p_motivo ?? '').trim()) {
        throw new ErrorApi(400, 'El motivo de anulación es obligatorio', '22023');
      }
      pago.anulado_en = new Date(this.reloj.ahora()).toISOString();
      this.revertir(pago);
      return null;
    }
    if (nombre === 'reporte_indicadores') {
      if (args.p_org_id !== ID_ORG) throw new ErrorApi(403, 'Sin permiso', '42501');
      return indicadoresDemo(this.contextoReportes(), args);
    }
    if (nombre === 'exportar_datos') {
      const p = args.p as Fila;
      if (p.org_id !== ID_ORG) throw new ErrorApi(403, 'Sin permiso', '42501');
      const pagina = exportarDemo(this.contextoReportes(), p);
      if (p.cursor === null || p.cursor === undefined) {
        const { conjunto, desde, hasta, ruta_id } = p;
        this.auditoriaExportar.push({ conjunto, desde, hasta, ruta_id });
      }
      return structuredClone(pagina);
    }
    if (nombre === 'estado_cuenta') {
      return structuredClone(estadoCuentaDemo(this.contextoReportes(), args.p_cliente_id));
    }
    if (nombre === 'bandeja_verificacion') {
      if (this.rol !== 'admin' && this.rol !== 'supervisor') {
        throw new ErrorApi(403, 'Sin permiso para ver la bandeja de verificacion', '42501');
      }
      return bandejaDemo(args, this.cobros, this.clientes, this.cuotas, this.archivos, (s) =>
        this.caja.estaCerrada(s),
      ).map((e) => ({ ...e, cobrador: { ...e.cobrador, nombre: this.nombrePerfil } }));
    }
    if (nombre === 'verificar_pago') return this.verificarPago(args);
    if (nombre === 'proponer_reintegro') {
      if (this.rol !== 'admin' && this.rol !== 'supervisor') {
        throw new ErrorApi(403, 'Pago no encontrado o sin permiso', '42501');
      }
      const pago = this.cobros.find((p) => p.id === args.p_pago_id);
      if (!pago) throw new ErrorApi(403, 'Pago no encontrado o sin permiso', '42501');
      return this.propuestaDe(pago);
    }
    const caja = this.caja.rpc(nombre, args);
    if (caja) {
      const clave =
        nombre === 'precerrar_caja'
          ? (`precierre:${String(args.p_id)}` as const)
          : nombre === 'registrar_movimiento_caja'
            ? (`movimientos_caja:${String((args.p as Fila).id)}` as const)
            : null;
      if (clave) {
        this.intentos.set(clave, (this.intentos.get(clave) ?? 0) + 1);
        const [tabla, id] = clave.split(':') as ['precierre' | 'movimientos_caja', string];
        if (!this.recibidos[tabla].some((f) => f.id === id)) {
          const fila = nombre === 'precerrar_caja' ? { ...args, id } : (args.p as Fila);
          this.recibidos[tabla].push(structuredClone(fila));
        }
      }
      return structuredClone(caja.valor);
    }
    if (nombre === 'crear_credito' || nombre === 'renovar_credito') {
      return this.creditoNuevo(args.p as Fila, nombre === 'renovar_credito');
    }
    if (nombre === 'registrar_pago_oficina') return this.pagoOficina(args.p as Fila);
    if (nombre === 'guardar_plan_ruta') return this.guardarPlan(args.p as Fila);
    if (nombre === 'fijar_ubicacion_cliente') return this.fijarUbicacion(args);
    if (nombre === 'novedades_ruta') {
      return structuredClone(this.novedades((args.p_desde as string | null) ?? null));
    }
    throw new ErrorApi(404, `Función desconocida: ${nombre}`);
  }
}

function personaDemo(
  perfil_id: string,
  usuario: string,
  nombre: string,
  rol: Rol = 'cobrador',
): Persona {
  return {
    perfil_id,
    usuario,
    nombre,
    telefono: null,
    rol,
    activo: true,
    tope_gasto_diario: null,
    tope_credito: null,
  };
}

const NOMBRE_ROL = { admin: 'Administrador', supervisor: 'Supervisor', cobrador: 'Cobrador' };
const SEDES = ['de la 10', 'de la 24', 'del Parque', 'de la Plaza'];

/** Quien entra, y (si la empresa ya funciona) una supervisora y dos plantillas ficticias. */
function sembrarEmpresa(admin: AdminDemo, rol: Rol, vacia: boolean): void {
  admin.personas.push(personaDemo(ID_PERFIL, USUARIO_DEMO, 'Cobrador de demostración', rol));
  if (vacia) return;
  const supervisora = idDet('0000a002', 90);
  admin.personas.push(
    personaDemo(supervisora, 'sandra.demo', 'Sandra Supervisora (ficticia)', 'supervisor'),
  );
  const base = {
    org_id: ID_ORG,
    activa: true,
    modalidad: 'tasa_fija_capital' as const,
    cada_k_dias: null,
    tasa_bp: 2000,
    dias_gracia: 0,
    mora_activa: false,
    mora_tasa_bp: null,
    excluir_domingos: true,
    excluir_festivos: false,
  };
  admin.plantillas.push(
    {
      ...base,
      id: idDet('0000a007', 1),
      nombre: 'Diario 24 cuotas (ficticia)',
      frecuencia: 'diaria',
      num_cuotas: 24,
    },
    {
      ...base,
      id: idDet('0000a007', 2),
      nombre: 'Semanal 8 cuotas (ficticia)',
      frecuencia: 'semanal',
      num_cuotas: 8,
    },
  );
}
