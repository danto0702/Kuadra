import { asignarAbono, diasMora, rangoAging, sumarDias } from '@kuadra/dominio';
import { ErrorApi } from './api';
import type { ApiKuadra } from './api';
import { hoyISO, relojSistema } from './reloj';
import type { Reloj } from './reloj';
import type {
  Cliente,
  ContextoOrg,
  Credito,
  Cuota,
  DescargaRuta,
  Organizacion,
  RespuestaAcceso,
  TablaServidor,
  Tokens,
} from './tipos';

/**
 * API en memoria con DATOS FICTICIOS. Se usa en pruebas y en el modo demostración.
 * Credenciales de demostración: usuario `demo`, PIN `123456`.
 * Imita las reglas del servidor que importan al cliente: inserción idempotente por id,
 * índice único de referencias (23505) y asignación FIFO de abonos.
 */
export { USUARIO_DEMO, PIN_DEMO } from './demo';
import { USUARIO_DEMO, PIN_DEMO } from './demo';
export const REFERENCIA_DUPLICADA_DEMO = { banco: 'Nequi', referencia: 'DUP-100' };

export interface OpcionesSimulada {
  clientes?: number;
  latenciaMs?: number;
  cajaAbierta?: boolean;
  rutas?: number;
  reloj?: Reloj;
  config?: Record<string, unknown>;
}

type Fila = Record<string, unknown>;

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

function normalizarRef(ref: string): string {
  return ref.replace(/[\s-]/g, '').toUpperCase();
}

interface PagoServidor extends Fila {
  id: string;
  credito_id: string;
  monto: number;
  banco?: string | null;
  referencia?: string | null;
  anulado_en?: string | null;
  estado_verificacion?: string;
}

export class ApiSimulada implements ApiKuadra {
  /** Filas aceptadas, por tabla (sin duplicados por id). */
  readonly recibidos: Record<TablaServidor, Fila[]> = {
    pagos: [],
    gastos: [],
    novedades_cliente: [],
    clientes: [],
  };
  /** Cuántas veces llegó cada `tabla:id` (aunque el servidor lo ignorara por duplicado). */
  readonly intentos = new Map<string, number>();
  readonly rpcLlamadas: Array<{ nombre: string; args: Record<string, unknown> }> = [];
  latenciaMs: number;
  cajaAbierta: boolean;

  private readonly reloj: Reloj;
  private readonly clientes: Cliente[] = [];
  private readonly creditos: Credito[] = [];
  private readonly cuotas: Cuota[] = [];
  private readonly pagos: PagoServidor[] = [];
  private readonly asignaciones = new Map<string, Array<{ cuotaId: string; monto: number }>>();
  private readonly org: Organizacion;
  private readonly cantidadRutas: number;
  private token: string | null = null;
  private revocadaEn: string | null = null;
  private fallosPendientes: number[] = [];
  private contadorTokens = 0;
  private intentosFallidos = 0;
  private readonly oyentes = new Set<(t: Tokens) => void>();

  constructor(opciones: OpcionesSimulada = {}) {
    this.latenciaMs = opciones.latenciaMs ?? 0;
    this.cajaAbierta = opciones.cajaAbierta ?? true;
    this.reloj = opciones.reloj ?? relojSistema;
    this.cantidadRutas = opciones.rutas ?? 1;
    this.org = {
      id: ID_ORG,
      nombre: 'Negocio de demostración (ficticio)',
      zona_horaria: 'America/Bogota',
      config: {
        demo: true,
        ventana_anulacion_min: 10,
        qr_url: '/demo-qr.svg',
        llaves: [{ tipo: 'Bre-B', valor: '@negocio-demo (ficticia)' }],
        bancos: ['Nequi', 'Daviplata', 'Bancolombia', 'Bre-B'],
        ...opciones.config,
      },
    };
    this.sembrar(opciones.clientes ?? 12);
  }

  // ---------------------------------------------------------------- semilla
  private hoy(): string {
    return hoyISO(this.reloj.ahora(), this.org.zona_horaria);
  }

  private sembrar(n: number): void {
    const hoy = this.hoy();
    for (let i = 0; i < n; i += 1) {
      const cid = idDet('0000c001', i + 1);
      const negocio = `${NOMBRES[i % NOMBRES.length]} ${Math.floor(i / NOMBRES.length) + 1}`;
      this.clientes.push({
        id: cid,
        org_id: ID_ORG,
        ruta_id: idRuta(1),
        nombre: PERSONAS[i % PERSONAS.length] ?? 'Persona',
        apodo: negocio,
        documento: String(1_000_000_000 + i * 37),
        telefono: String(3_000_000_000 + i * 13),
        direccion: `Calle ${10 + (i % 80)} # ${i % 30}-${(i * 7) % 90} (ficticia)`,
        lat: null,
        lng: null,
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
        monto: 1000,
        banco: REFERENCIA_DUPLICADA_DEMO.banco,
        referencia: REFERENCIA_DUPLICADA_DEMO.referencia,
        estado_verificacion: 'por_verificar',
        grupo_pago_id: idDet('0000f002', 1),
        sesion_caja_id: ID_SESION_CAJA,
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
    this.pagos.push(pago);
  }

  // ------------------------------------------------------ control para pruebas
  /** Hace fallar las próximas `n` llamadas de datos con ese estado HTTP (0 = sin red). */
  fallarProximas(n: number, estado = 0): void {
    this.fallosPendientes = Array.from({ length: n }, () => estado);
  }

  /** Revoca la sesión: toda llamada siguiente responde 401 y el perfil trae sesiones_revocadas_en. */
  revocarSesion(): void {
    this.revocadaEn = new Date(this.reloj.ahora()).toISOString();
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
    if (!this.token) throw new ErrorApi(401, 'No autenticado');
    if (this.revocadaEn) throw new ErrorApi(401, 'Sesión revocada');
    const fallo = this.fallosPendientes.shift();
    if (fallo !== undefined) {
      throw new ErrorApi(fallo, fallo === 0 ? 'Sin conexión (simulada)' : 'Falla simulada');
    }
  }

  // --------------------------------------------------------------- ApiKuadra
  async acceso(usuario: string, pin: string): Promise<RespuestaAcceso> {
    if (this.latenciaMs > 0) await new Promise((r) => setTimeout(r, this.latenciaMs));
    if (this.fallosPendientes.length) {
      const e = this.fallosPendientes.shift() ?? 0;
      throw new ErrorApi(e, 'Falla simulada');
    }
    if (this.intentosFallidos >= 5) {
      throw new ErrorApi(423, 'bloqueado', 'bloqueado', {
        hasta: new Date(this.reloj.ahora() + 15 * 60_000).toISOString(),
      });
    }
    if (usuario !== USUARIO_DEMO || pin !== PIN_DEMO) {
      this.intentosFallidos += 1;
      throw new ErrorApi(401, 'credenciales', 'credenciales');
    }
    this.intentosFallidos = 0;
    const t = this.nuevosTokens();
    this.token = t.access_token;
    return {
      ...t,
      perfil: { id: ID_PERFIL, usuario: USUARIO_DEMO, nombre: 'Cobrador de demostración' },
    };
  }

  private nuevosTokens(): Tokens {
    this.contadorTokens += 1;
    return {
      access_token: `sim-a-${this.contadorTokens}`,
      refresh_token: `sim-r-${this.contadorTokens}`,
      expires_at: Math.floor(this.reloj.ahora() / 1000) + 3600,
    };
  }

  async establecerSesion(tokens: Tokens): Promise<void> {
    if (!tokens.access_token.startsWith('sim-')) throw new ErrorApi(401, 'Sesión inválida');
    this.token = tokens.access_token;
  }

  alCambiarTokens(cb: (t: Tokens) => void): () => void {
    this.oyentes.add(cb);
    return () => this.oyentes.delete(cb);
  }

  async refrescarSesion(): Promise<Tokens | null> {
    if (!this.token || this.revocadaEn) return null;
    const t = this.nuevosTokens();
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
        rol: 'cobrador',
        config: structuredClone(this.org.config),
        rutas: Array.from({ length: this.cantidadRutas }, (_, i) => ({
          id: idRuta(i + 1),
          nombre: i === 0 ? 'Ruta Centro (ficticia)' : `Ruta ${i + 1} (ficticia)`,
          cobrador_id: ID_PERFIL,
        })),
      },
    ];
  }

  async descargar_ruta(rutaId: string): Promise<DescargaRuta> {
    await this.pasar();
    const vigentes = this.pagos.filter(
      (p) => !p.anulado_en && p.estado_verificacion !== 'rechazado',
    );
    const creditos = this.creditos.map((c) => {
      const cuotas = this.cuotasDe(c.id);
      const saldo = cuotas.reduce((s, q) => s + (q.valor - q.pagado), 0);
      const dias = diasMora(cuotas, this.hoy(), 0);
      return { ...c, saldo, dias_mora: dias, rango_aging: rangoAging(dias) };
    });
    const idsConSaldo = new Set(creditos.filter((c) => (c.saldo ?? 0) > 0).map((c) => c.id));
    return structuredClone({
      generado_en: new Date(this.reloj.ahora()).toISOString(),
      perfil: { id: ID_PERFIL, sesiones_revocadas_en: this.revocadaEn },
      ruta: { id: rutaId, nombre: 'Ruta Centro (ficticia)', cobrador_id: ID_PERFIL },
      org: this.org,
      sesion_abierta: this.cajaAbierta
        ? { id: ID_SESION_CAJA, fecha: this.hoy(), estado: 'abierta', base_inicial: 50_000 }
        : null,
      clientes: this.clientes,
      creditos: creditos.filter((c) => idsConSaldo.has(c.id)),
      cuotas: this.cuotas.filter((c) => c.valor - c.pagado > 0 && idsConSaldo.has(c.credito_id)),
      plantillas: [],
      pagos_sesion: (this.cajaAbierta ? vigentes : []) as DescargaRuta['pagos_sesion'],
    });
  }

  async insertar(tabla: TablaServidor, filas: Fila[]): Promise<void> {
    await this.pasar();
    for (const fila of filas) {
      const id = String(fila.id);
      const clave = `${tabla}:${id}`;
      this.intentos.set(clave, (this.intentos.get(clave) ?? 0) + 1);
      if (this.recibidos[tabla].some((f) => f.id === id)) continue; // ignore-duplicates
      if (tabla === 'pagos') this.validarPago(fila);
      this.recibidos[tabla].push(structuredClone(fila));
      if (tabla === 'pagos') this.aplicarPagoServidor(structuredClone(fila));
    }
  }

  private validarPago(fila: Fila): void {
    const monto = Number(fila.monto);
    if (!Number.isInteger(monto) || monto <= 0) {
      throw new ErrorApi(400, 'monto inválido', '23514');
    }
    if (!this.creditos.some((c) => c.id === fila.credito_id)) {
      throw new ErrorApi(409, 'crédito inexistente', '23503');
    }
    const ref = typeof fila.referencia === 'string' ? normalizarRef(fila.referencia) : '';
    if (ref) {
      const banco = String(fila.banco ?? '')
        .trim()
        .toLowerCase();
      const repetido = this.pagos.some(
        (p) =>
          !p.anulado_en &&
          p.estado_verificacion !== 'rechazado' &&
          typeof p.referencia === 'string' &&
          normalizarRef(p.referencia) === ref &&
          String(p.banco ?? '')
            .trim()
            .toLowerCase() === banco,
      );
      if (repetido) {
        throw new ErrorApi(
          409,
          'duplicate key value violates unique constraint "pagos_referencia_uq"',
          '23505',
        );
      }
    }
  }

  async rpc(nombre: string, args: Record<string, unknown>): Promise<unknown> {
    this.rpcLlamadas.push({ nombre, args });
    if (nombre === 'mis_contextos') return this.mis_contextos();
    if (nombre === 'descargar_ruta') return this.descargar_ruta(String(args.p_ruta_id));
    await this.pasar();
    if (nombre === 'anular_pago') {
      const pago = this.pagos.find((p) => p.id === args.p_pago_id);
      if (!pago) throw new ErrorApi(403, 'Pago no encontrado o sin permiso', '42501');
      if (pago.anulado_en) throw new ErrorApi(400, 'El pago ya está anulado', '22023');
      if (!String(args.p_motivo ?? '').trim()) {
        throw new ErrorApi(400, 'El motivo de anulación es obligatorio', '22023');
      }
      pago.anulado_en = new Date(this.reloj.ahora()).toISOString();
      for (const a of this.asignaciones.get(pago.id) ?? []) {
        const c = this.cuotas.find((x) => x.id === a.cuotaId);
        if (c) c.pagado -= a.monto;
      }
      return null;
    }
    throw new ErrorApi(404, `Función desconocida: ${nombre}`);
  }
}
