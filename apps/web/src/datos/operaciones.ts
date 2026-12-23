import { uuidv7 } from '@kuadra/dominio';
import { ErrorApi } from './api';
import type { ApiKuadra } from './api';
import { dispositivoId } from './db';
import type { KuadraDB } from './db';
import { prepararCliente } from './busqueda';
import { leerFoto } from './imagen';
import { ARRANQUE_ID, relojSistema } from './reloj';
import type { Reloj } from './reloj';
import type {
  Cliente,
  ClienteLocal,
  ContextoActivo,
  CuentaDestino,
  GastoLocal,
  GastoServidor,
  ItemOutbox,
  MetodoPago,
  MovimientoLocal,
  NovedadLocal,
  OrgConfig,
  PagoLocal,
  PlanLocal,
  PlanVisitas,
  SesionCajaServidor,
  TablaServidor,
  TipoNovedad,
} from './tipos';

/** Versión de la política de tratamiento de datos que se acepta/informa en la app. */
export const VERSION_POLITICA = '1.0';

/** Error de regla de negocio con mensaje listo para mostrar. */
export class ErrorNegocio extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = 'ErrorNegocio';
  }
}

export interface Entorno {
  db: KuadraDB;
  reloj?: Reloj;
  nuevoId?: () => string;
}

export interface Ubicacion {
  lat: number;
  lng: number;
}

const CAMPOS_PAGO = [
  'id',
  'org_id',
  'credito_id',
  'cliente_id',
  'ruta_id',
  'cobrador_id',
  'sesion_caja_id',
  'metodo',
  'cuenta_destino',
  'monto',
  'banco',
  'referencia',
  'grupo_pago_id',
  'origen',
  'estado_verificacion',
  'client_created_at',
  'dispositivo_id',
  'lat',
  'lng',
  'comprobante_path',
] as const;

const CAMPOS_GASTO = [
  'id',
  'org_id',
  'sesion_caja_id',
  'ruta_id',
  'cobrador_id',
  'categoria',
  'monto',
  'nota',
  'client_created_at',
  'dispositivo_id',
  'lat',
  'lng',
  'foto_recibo_path',
] as const;

const CAMPOS_NOVEDAD = [
  'id',
  'org_id',
  'cliente_id',
  'ruta_id',
  'cobrador_id',
  'tipo',
  'fecha_promesa',
  'nota',
  'lat',
  'lng',
  'client_created_at',
  'dispositivo_id',
] as const;

const CAMPOS_CLIENTE = [
  'id',
  'org_id',
  'ruta_id',
  'nombre',
  'apodo',
  'documento',
  'telefono',
  'direccion',
  'lat',
  'lng',
  'consentimiento_datos_en',
  'consentimiento_canal',
  'consentimiento_version_politica',
  'client_created_at',
  'dispositivo_id',
] as const;

function elegir(origen: object, campos: readonly string[]): Record<string, unknown> {
  const o = origen as Record<string, unknown>;
  const salida: Record<string, unknown> = {};
  for (const c of campos) if (o[c] !== undefined) salida[c] = o[c];
  return salida;
}

/** Ruta determinista del archivo en el bucket `kuadra-comprobantes`. */
export function rutaFoto(org: string, tipo: 'pagos' | 'gastos', id: string): string {
  return `${org}/${tipo}/${id}.webp`;
}

/** Deja la foto en la cola de la fase 2: sube después de que su registro llegue al servidor. */
async function encolarFoto(
  db: KuadraDB,
  path: string,
  clave: string,
  foto: Awaited<ReturnType<typeof leerFoto>>,
): Promise<void> {
  await db.fotos.put({
    path,
    clave,
    ...foto,
    estado: 'pendiente',
    intentos: 0,
    proximo_intento: 0,
  });
}

/** Encola de forma idempotente: la misma clave `tabla:id` nunca se encola dos veces. */
async function encolar(
  db: KuadraDB,
  tabla: TablaServidor,
  fila: Record<string, unknown>,
  ahora: number,
): Promise<void> {
  const clave = `${tabla}:${String(fila.id)}`;
  const existente = await db.outbox.where('clave').equals(clave).first();
  if (existente) return;
  const item: ItemOutbox = {
    clave,
    tabla,
    fila,
    estado: 'pendiente',
    intentos: 0,
    proximo_intento: 0,
    creado_ms: ahora,
  };
  await db.outbox.add(item);
}

interface Base {
  contexto: ContextoActivo;
  caja: SesionCajaServidor | null;
  dispositivo: string;
  ahora: number;
  iso: string;
  nuevoId: () => string;
}

async function leerBase(e: Entorno): Promise<Base> {
  const reloj = e.reloj ?? relojSistema;
  const nuevoId = e.nuevoId ?? (() => uuidv7());
  const contexto = await e.db.leerMeta<ContextoActivo>('contexto');
  if (!contexto) throw new ErrorNegocio('Elige primero tu ruta.');
  const caja = (await e.db.leerMeta<SesionCajaServidor | null>('sesion_caja')) ?? null;
  const dispositivo = await dispositivoId(e.db, nuevoId);
  const ahora = reloj.ahora();
  return { contexto, caja, dispositivo, ahora, iso: new Date(ahora).toISOString(), nuevoId };
}

export const MENSAJE_CAJA_CERRADA =
  'Tu caja de hoy no está abierta. Pídele a tu supervisor que la abra.';

export const MENSAJE_PRECIERRE =
  'Tu caja está en precierre: ya no puedes registrar cobros, gastos ni entregas en esta jornada.';

/** Lanza si no hay una caja que reciba registros nuevos. */
function exigirCajaAbierta(caja: SesionCajaServidor | null): SesionCajaServidor {
  if (!caja) throw new ErrorNegocio(MENSAJE_CAJA_CERRADA);
  if (caja.estado === 'precerrada') throw new ErrorNegocio(MENSAJE_PRECIERRE);
  return caja;
}

// --------------------------------------------------------------------- cobro
export interface ParteCobro {
  metodo: MetodoPago;
  monto: number;
  cuenta_destino?: CuentaDestino;
  banco?: string;
  referencia?: string;
  /** Foto del comprobante (solo pago digital). */
  foto?: Blob | null;
  /** Crédito al que va esta parte; si no se dice, el de la entrada. */
  credito_id?: string;
}

export interface EntradaCobro {
  cliente_id: string;
  credito_id: string;
  partes: ParteCobro[];
  ubicacion?: Ubicacion | null;
  /** Saldo del crédito: impide cobrar más de lo que se debe. */
  saldoCredito?: number;
  /** Saldo de cada crédito, cuando el cobro se reparte. */
  saldos?: Record<string, number>;
}

export function validarPartes(partes: readonly ParteCobro[], saldoCredito?: number): void {
  if (partes.length === 0) throw new ErrorNegocio('Falta el monto del cobro.');
  let total = 0;
  for (const p of partes) {
    if (!Number.isSafeInteger(p.monto) || p.monto <= 0) {
      throw new ErrorNegocio('El monto debe ser mayor que cero.');
    }
    total += p.monto;
    if (p.metodo === 'digital') {
      if (!p.cuenta_destino) throw new ErrorNegocio('Elige a qué cuenta entró el dinero.');
      if (!p.banco?.trim()) throw new ErrorNegocio('Elige el banco o la billetera.');
      if (!p.referencia?.trim()) throw new ErrorNegocio('La referencia del pago es obligatoria.');
    }
  }
  if (saldoCredito !== undefined && total > saldoCredito) {
    throw new ErrorNegocio('El monto supera lo que debe el cliente.');
  }
}

export async function registrarCobro(
  e: Entorno,
  entrada: EntradaCobro,
): Promise<{ grupo_pago_id: string; pagos: PagoLocal[] }> {
  validarPartes(entrada.partes, entrada.saldoCredito);
  for (const [credito, saldo] of Object.entries(entrada.saldos ?? {})) {
    const abono = entrada.partes
      .filter((p) => (p.credito_id ?? entrada.credito_id) === credito)
      .reduce((s, p) => s + p.monto, 0);
    if (abono > saldo) throw new ErrorNegocio('El monto supera lo que debe en ese crédito.');
  }
  const reloj = e.reloj ?? relojSistema;
  // Las fotos se leen antes: esperar dentro de la transacción la cerraría.
  const fotos = await Promise.all(
    entrada.partes.map((p) => (p.metodo === 'digital' && p.foto ? leerFoto(p.foto) : null)),
  );
  return e.db.transaction('rw', [e.db.pagos, e.db.outbox, e.db.meta, e.db.fotos], async () => {
    const b = await leerBase(e);
    const caja = exigirCajaAbierta(b.caja);
    const grupo = b.nuevoId();
    const pagos: PagoLocal[] = [];
    // Un comprobante, una foto: la lleva la primera parte digital y la comparten las demás.
    let conFoto = false;
    for (const [i, parte] of entrada.partes.entries()) {
      const digital = parte.metodo === 'digital';
      const pago: PagoLocal = {
        id: b.nuevoId(),
        org_id: b.contexto.org_id,
        credito_id: parte.credito_id ?? entrada.credito_id,
        cliente_id: entrada.cliente_id,
        ruta_id: b.contexto.ruta_id,
        cobrador_id: b.contexto.perfil_id,
        sesion_caja_id: caja.id,
        metodo: parte.metodo,
        cuenta_destino: digital ? (parte.cuenta_destino ?? null) : null,
        monto: parte.monto,
        banco: digital ? (parte.banco?.trim() ?? null) : null,
        referencia: digital ? (parte.referencia?.trim() ?? null) : null,
        grupo_pago_id: grupo,
        origen: 'campo',
        estado_verificacion: digital ? 'por_verificar' : 'no_aplica',
        client_created_at: b.iso,
        dispositivo_id: b.dispositivo,
        lat: entrada.ubicacion?.lat ?? null,
        lng: entrada.ubicacion?.lng ?? null,
        estado: 'pendiente',
        base_servidor: false,
        creado_ms: b.ahora,
        mono_ms: typeof performance !== 'undefined' ? performance.now() : undefined,
        arranque_id: ARRANQUE_ID,
      };
      const foto = conFoto ? null : (fotos[i] ?? null);
      if (foto) conFoto = true;
      if (foto) pago.comprobante_path = rutaFoto(pago.org_id, 'pagos', pago.id);
      await e.db.pagos.add(pago);
      if (foto) await encolarFoto(e.db, pago.comprobante_path!, `pagos:${pago.id}`, foto);
      await encolar(e.db, 'pagos', elegir(pago, CAMPOS_PAGO), reloj.ahora());
      pagos.push(pago);
    }
    return { grupo_pago_id: grupo, pagos };
  });
}

// ---------------------------------------------------------------- anulación
export function ventanaAnulacionMin(config: OrgConfig | undefined): number {
  const v = config?.ventana_anulacion_min;
  return typeof v === 'number' && v >= 0 ? v : 10;
}

/** Milisegundos desde que se creó el pago, sin dejar que un reloj atrasado amplíe la ventana. */
export function transcurridoMs(pago: PagoLocal, ahora: number): number {
  const reloj = Math.max(0, ahora - pago.creado_ms);
  if (pago.arranque_id === ARRANQUE_ID && pago.mono_ms !== undefined) {
    return Math.max(reloj, performance.now() - pago.mono_ms);
  }
  return reloj;
}

export function dentroDeVentana(pago: PagoLocal, ventanaMin: number, ahora: number): boolean {
  return transcurridoMs(pago, ahora) <= ventanaMin * 60_000;
}

export const MOTIVOS_ANULACION = [
  'Monto equivocado',
  'Cliente equivocado',
  'Error al digitar',
  'El cliente no pagó',
] as const;

/**
 * Deshace un cobro (todas sus partes). Lo que no se ha subido se quita de la cola; lo que ya
 * se subió se anula en el servidor con `anular_pago` y motivo.
 */
export async function deshacerCobro(
  e: Entorno,
  api: ApiKuadra,
  grupoPagoId: string,
  motivo: string,
): Promise<void> {
  const partes = await e.db.pagos.where('grupo_pago_id').equals(grupoPagoId).toArray();
  const vigentes = partes.filter((p) => !p.anulado_en);
  const caja = await e.db.leerMeta<SesionCajaServidor | null>('sesion_caja');
  if (caja?.estado === 'precerrada' && vigentes.some((p) => p.sesion_caja_id === caja.id)) {
    throw new ErrorNegocio(MENSAJE_PRECIERRE);
  }
  const subidos = vigentes.filter((p) => p.estado === 'subido');
  if (subidos.length > 0) {
    if (!motivo.trim()) throw new ErrorNegocio('Elige el motivo para deshacer el cobro.');
    for (const p of subidos) {
      try {
        await api.rpc('anular_pago', { p_pago_id: p.id, p_motivo: motivo });
      } catch (err) {
        if (err instanceof ErrorApi && err.transitorio) {
          throw new ErrorNegocio('Necesitas conexión para deshacer un cobro que ya se envió.');
        }
        if (err instanceof ErrorApi) throw new ErrorNegocio(err.message);
        throw err;
      }
      await e.db.pagos.update(p.id, { anulado_en: new Date().toISOString() });
    }
  }
  await e.db.transaction('rw', [e.db.pagos, e.db.outbox, e.db.fotos], async () => {
    for (const p of vigentes.filter((x) => x.estado !== 'subido')) {
      await e.db.fotos.where('clave').equals(`pagos:${p.id}`).delete();
      await e.db.outbox.where('clave').equals(`pagos:${p.id}`).delete();
      await e.db.pagos.delete(p.id);
    }
  });
}

// ------------------------------------------------------------------- gastos
export const CATEGORIAS_GASTO = [
  ['gasolina', 'Gasolina'],
  ['peajes', 'Peajes'],
  ['alimentacion', 'Alimentación'],
  ['mantenimiento', 'Mantenimiento'],
  ['otro', 'Otro'],
] as const;

export async function registrarGasto(
  e: Entorno,
  entrada: {
    categoria: string;
    monto: number;
    nota?: string;
    foto?: Blob | null;
    ubicacion?: Ubicacion | null;
  },
): Promise<GastoLocal> {
  if (!Number.isSafeInteger(entrada.monto) || entrada.monto <= 0) {
    throw new ErrorNegocio('El monto debe ser mayor que cero.');
  }
  if (!entrada.categoria) throw new ErrorNegocio('Elige la categoría del gasto.');
  const foto = entrada.foto ? await leerFoto(entrada.foto) : null;
  return e.db.transaction('rw', [e.db.gastos, e.db.outbox, e.db.meta, e.db.fotos], async () => {
    const b = await leerBase(e);
    const caja = exigirCajaAbierta(b.caja);
    const sobreTope = await superaTope(e.db, caja.id, entrada.monto);
    if (sobreTope && !entrada.foto) {
      throw new ErrorNegocio(
        'Este gasto supera tu tope del día: toma la foto del recibo. Quedará por aprobar.',
      );
    }
    const gasto: GastoLocal = {
      id: b.nuevoId(),
      org_id: b.contexto.org_id,
      sesion_caja_id: caja.id,
      ruta_id: b.contexto.ruta_id,
      cobrador_id: b.contexto.perfil_id,
      categoria: entrada.categoria,
      monto: entrada.monto,
      nota: entrada.nota?.trim() || null,
      client_created_at: b.iso,
      dispositivo_id: b.dispositivo,
      lat: entrada.ubicacion?.lat ?? null,
      lng: entrada.ubicacion?.lng ?? null,
      estado: 'pendiente',
      creado_ms: b.ahora,
    };
    if (sobreTope) gasto.requiere_aprobacion = true;
    if (foto) gasto.foto_recibo_path = rutaFoto(gasto.org_id, 'gastos', gasto.id);
    await e.db.gastos.add(gasto);
    if (foto) await encolarFoto(e.db, gasto.foto_recibo_path!, `gastos:${gasto.id}`, foto);
    await encolar(e.db, 'gastos', elegir(gasto, CAMPOS_GASTO), b.ahora);
    return gasto;
  });
}

/** ¿Con este gasto se pasa el tope del día? (mismo criterio que el servidor). */
async function superaTope(db: KuadraDB, sesionId: string, monto: number): Promise<boolean> {
  const tope = await db.leerMeta<number | null>('tope_gasto');
  if (typeof tope !== 'number') return false;
  const servidor = (await db.leerMeta<GastoServidor[]>('gastos_servidor')) ?? [];
  const conocidos = new Set(servidor.map((g) => g.id));
  const locales = (await db.gastos.toArray()).filter(
    (g) => g.sesion_caja_id === sesionId && g.estado !== 'rechazado' && !conocidos.has(g.id),
  );
  const previo = [
    ...servidor.filter((g) => g.sesion_caja_id === sesionId && !g.rechazado),
    ...locales,
  ].reduce((s, g) => s + g.monto, 0);
  return previo + monto > tope;
}

// --------------------------------------------------------------------- caja
/** Entrega de efectivo a mitad de jornada. Queda por confirmar hasta que la reciban. */
export async function registrarEntrega(
  e: Entorno,
  entrada: { monto: number; nota?: string },
): Promise<MovimientoLocal> {
  if (!Number.isSafeInteger(entrada.monto) || entrada.monto <= 0) {
    throw new ErrorNegocio('El monto debe ser mayor que cero.');
  }
  return e.db.transaction('rw', [e.db.movimientos, e.db.outbox, e.db.meta], async () => {
    const b = await leerBase(e);
    const caja = exigirCajaAbierta(b.caja);
    const m: MovimientoLocal = {
      id: b.nuevoId(),
      sesion_caja_id: caja.id,
      tipo: 'entrega_parcial',
      monto: entrada.monto,
      nota: entrada.nota?.trim() || null,
      estado_confirmacion: 'por_confirmar',
      client_created_at: b.iso,
      estado: 'pendiente',
      creado_ms: b.ahora,
    };
    await e.db.movimientos.add(m);
    await encolar(
      e.db,
      'movimientos_caja',
      {
        id: m.id,
        sesion_caja_id: m.sesion_caja_id,
        tipo: m.tipo,
        monto: m.monto,
        nota: m.nota,
        client_created_at: m.client_created_at,
        dispositivo_id: b.dispositivo,
      },
      b.ahora,
    );
    return m;
  });
}

/**
 * Precierre: el cobrador declara el efectivo que entrega. Funciona sin señal (queda en la cola,
 * detrás de lo registrado antes) y desde ese momento el teléfono no admite más registros.
 */
export async function precerrarCaja(e: Entorno, efectivoDeclarado: number): Promise<void> {
  if (!Number.isSafeInteger(efectivoDeclarado) || efectivoDeclarado < 0) {
    throw new ErrorNegocio('Escribe el efectivo que contaste.');
  }
  await e.db.transaction('rw', [e.db.outbox, e.db.meta], async () => {
    const b = await leerBase(e);
    const caja = exigirCajaAbierta(b.caja);
    const id = b.nuevoId();
    await encolar(
      e.db,
      'precierre',
      {
        id,
        p_sesion_id: caja.id,
        p_efectivo_declarado: efectivoDeclarado,
        p_id: id,
        p_creado_en: b.iso,
      },
      b.ahora,
    );
    await e.db.guardarMeta('sesion_caja', {
      ...caja,
      estado: 'precerrada',
      efectivo_declarado: efectivoDeclarado,
      precierre_en: b.iso,
      precierre_local: true,
    } satisfies SesionCajaServidor);
  });
}

// ---------------------------------------------------------------- novedades
export const TIPOS_NOVEDAD: ReadonlyArray<readonly [TipoNovedad, string]> = [
  ['no_encontrado', 'No lo encontré'],
  ['local_cerrado', 'Local cerrado'],
  ['promesa_pago', 'Promesa de pago'],
  ['viajo', 'Viajó'],
  ['otro', 'Otro'],
];

export async function registrarNovedad(
  e: Entorno,
  entrada: {
    cliente_id: string;
    tipo: TipoNovedad;
    fecha_promesa?: string | null;
    nota?: string;
    ubicacion?: Ubicacion | null;
  },
): Promise<NovedadLocal> {
  if (entrada.tipo === 'promesa_pago' && !entrada.fecha_promesa) {
    throw new ErrorNegocio('Indica la fecha de la promesa de pago.');
  }
  if (entrada.tipo === 'otro' && !entrada.nota?.trim()) {
    throw new ErrorNegocio('Cuéntanos qué pasó en la nota.');
  }
  return e.db.transaction('rw', [e.db.novedades, e.db.outbox, e.db.meta], async () => {
    const b = await leerBase(e);
    const n: NovedadLocal = {
      id: b.nuevoId(),
      org_id: b.contexto.org_id,
      cliente_id: entrada.cliente_id,
      ruta_id: b.contexto.ruta_id,
      cobrador_id: b.contexto.perfil_id,
      tipo: entrada.tipo,
      fecha_promesa: entrada.tipo === 'promesa_pago' ? (entrada.fecha_promesa ?? null) : null,
      nota: entrada.nota?.trim() || null,
      lat: entrada.ubicacion?.lat ?? null,
      lng: entrada.ubicacion?.lng ?? null,
      client_created_at: b.iso,
      dispositivo_id: b.dispositivo,
      estado: 'pendiente',
      creado_ms: b.ahora,
    };
    await e.db.novedades.add(n);
    await encolar(e.db, 'novedades_cliente', elegir(n, CAMPOS_NOVEDAD), b.ahora);
    return n;
  });
}

// ------------------------------------------------------------------ clientes
export interface EntradaCliente {
  nombre: string;
  apodo?: string;
  documento?: string;
  telefono?: string;
  direccion?: string;
  ubicacion?: Ubicacion | null;
  /** Casilla "El cliente autorizó el tratamiento de sus datos". */
  consentimiento: boolean;
}

export async function crearCliente(e: Entorno, entrada: EntradaCliente): Promise<ClienteLocal> {
  if (!entrada.nombre.trim()) throw new ErrorNegocio('Escribe el nombre del cliente.');
  if (!entrada.consentimiento) {
    throw new ErrorNegocio('Confirma que el cliente autorizó el tratamiento de sus datos.');
  }
  return e.db.transaction('rw', [e.db.clientes, e.db.outbox, e.db.meta], async () => {
    const b = await leerBase(e);
    const limpio = (v?: string) => v?.trim() || null;
    const cliente: Cliente = {
      id: b.nuevoId(),
      org_id: b.contexto.org_id,
      ruta_id: b.contexto.ruta_id,
      nombre: entrada.nombre.trim(),
      apodo: limpio(entrada.apodo),
      documento: limpio(entrada.documento),
      telefono: limpio(entrada.telefono),
      direccion: limpio(entrada.direccion),
      lat: entrada.ubicacion?.lat ?? null,
      lng: entrada.ubicacion?.lng ?? null,
      consentimiento_datos_en: b.iso,
      consentimiento_canal: 'presencial',
      consentimiento_version_politica: VERSION_POLITICA,
    };
    const local = prepararCliente(cliente, true);
    await e.db.clientes.add(local);
    await encolar(
      e.db,
      'clientes',
      elegir(
        { ...cliente, client_created_at: b.iso, dispositivo_id: b.dispositivo },
        CAMPOS_CLIENTE,
      ),
      b.ahora,
    );
    return local;
  });
}

// --------------------------------------------------------------------- mapa
export const PLAN_VACIO: PlanVisitas = { orden: [], base: null, circuito: false, seleccion: null };

/**
 * Cambia el plan de visitas partiendo del guardado (dentro de la transacción, para que dos toques
 * seguidos no se pisen). Solo queda en la cola el último: cada guardado usa un id nuevo, así uno
 * que vaya en camino no marca como enviado al que lo reemplazó.
 */
export async function modificarPlan(
  e: Entorno,
  cambiar: (plan: PlanVisitas) => PlanVisitas,
): Promise<void> {
  await e.db.transaction('rw', [e.db.outbox, e.db.meta], async () => {
    const b = await leerBase(e);
    const actual = await e.db.leerMeta<PlanLocal | null>('plan_ruta');
    const antes = actual?.plan ?? PLAN_VACIO;
    const plan = cambiar(antes);
    if (JSON.stringify(plan) === JSON.stringify(antes)) return;
    // Un cambio hecho sobre una versión es posterior a ella aunque el reloj del teléfono atrase.
    const previo = Date.parse(actual?.actualizado_en ?? '');
    const en = new Date(Math.max(b.ahora, Number.isNaN(previo) ? 0 : previo + 1)).toISOString();
    await e.db.guardarMeta('plan_ruta', { plan, actualizado_en: en } satisfies PlanLocal);
    await e.db.outbox.where('tabla').equals('plan_ruta').delete();
    await encolar(
      e.db,
      'plan_ruta',
      { id: b.nuevoId(), ruta_id: b.contexto.ruta_id, plan, cliente_en: en },
      b.ahora,
    );
  });
}

/** Fija la ubicación de un cliente. El cobrador solo puede si todavía no tiene. */
export async function fijarUbicacion(
  e: Entorno,
  clienteId: string,
  { lat, lng }: Ubicacion,
): Promise<void> {
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) {
    throw new ErrorNegocio('La ubicación no es válida.');
  }
  const punto = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
  await e.db.transaction('rw', [e.db.clientes, e.db.outbox, e.db.meta], async () => {
    const b = await leerBase(e);
    const cliente = await e.db.clientes.get(clienteId);
    if (!cliente) throw new ErrorNegocio('No encontramos al cliente.');
    if (b.contexto.rol === 'cobrador' && (cliente.lat !== null || cliente.lng !== null)) {
      throw new ErrorNegocio(
        'Este cliente ya tiene ubicación. Pide a tu supervisor que la cambie.',
      );
    }
    await e.db.clientes.update(clienteId, punto);
    await e.db.outbox
      .where('tabla')
      .equals('ubicacion_cliente')
      .filter((i) => i.fila.cliente_id === clienteId)
      .delete();
    await encolar(
      e.db,
      'ubicacion_cliente',
      { id: b.nuevoId(), cliente_id: clienteId, p_lat: punto.lat, p_lng: punto.lng },
      b.ahora,
    );
  });
}

// ------------------------------------------------------------------- cola
/** Quita de la lista un registro rechazado (el cobrador ya vio el aviso). */
export async function descartarRechazado(db: KuadraDB, clave: string): Promise<void> {
  const item = await db.outbox.where('clave').equals(clave).first();
  if (!item || item.estado !== 'rechazado') return;
  await db.transaction(
    'rw',
    [db.outbox, db.pagos, db.gastos, db.novedades, db.clientes, db.fotos, db.movimientos],
    async () => {
      await db.fotos.where('clave').equals(clave).delete();
      const id = String(item.fila.id);
      await db.outbox.delete(item.seq as number);
      if (item.tabla === 'pagos') await db.pagos.delete(id);
      if (item.tabla === 'gastos') await db.gastos.delete(id);
      if (item.tabla === 'novedades_cliente') await db.novedades.delete(id);
      if (item.tabla === 'clientes') await db.clientes.delete(id);
      if (item.tabla === 'movimientos_caja') await db.movimientos.delete(id);
    },
  );
}
