import { ErrorApi } from './api';
import type { ApiKuadra } from './api';
import { prepararCliente } from './busqueda';
import { ErrorNegocio } from './operaciones';
import { ErrorBaseBloqueada, ignorarBloqueo } from '../seguridad/cifradoLocal';
import type { KuadraDB } from './db';
import { relojSistema } from './reloj';
import type { Reloj } from './reloj';
import {
  bloqueada,
  colaPausada,
  esSuscripcionVencida,
  guardarSuscripcion,
  pausarCola,
} from './suscripcion';
import type { Suscripcion } from './suscripcion';
import type {
  ContextoActivo,
  DescargaRuta,
  EstadoSyncPago,
  ItemOutbox,
  NovedadesRuta,
  PagoLocal,
  PlanLocal,
  RespuestaPlan,
} from './tipos';
import { esDeMapa } from './tipos';

export const MENSAJE_REFERENCIA_DUPLICADA = 'Referencia ya registrada';
const ESPERA_BASE_MS = 2_000;
const ESPERA_MAX_MS = 5 * 60_000;
export const INTERVALO_AUTOMATICO_MS = 60_000;
/** Lo máximo que «Deshacer» espera a un envío en curso. */
export const TOPE_ESPERA_ENVIO_MS = 15_000;
export const MENSAJE_ENVIANDO =
  'El cobro se está enviando y la señal está lenta. Inténtalo de nuevo en un momento.';

export type EstadoSync = 'inactivo' | 'sincronizando' | 'sin_conexion' | 'error';

export interface ResultadoSync {
  subidos: number;
  rechazados: number;
  reintentos: number;
  descargado: boolean;
  /** La suscripción venció: la cola se conserva y espera. */
  pausada: boolean;
  /** Cerraron las sesiones de esta persona: hay que borrar datos. */
  sesionInvalida: boolean;
  /** La sesión murió sin estar revocada: todo se conserva hasta que la persona reconecte. */
  reconectar: boolean;
}

export interface OpcionesSync {
  db: KuadraDB;
  api: ApiKuadra;
  reloj?: Reloj;
  /** Se llama cuando la sesión quedó revocada. */
  alSesionInvalida?: () => void;
  /**
   * Con la sesión muerta: ¿la cerraron a propósito? Solo un «sí» borra; sin respuesta (o sin esta
   * opción) se conserva todo.
   */
  revocada?: () => Promise<boolean>;
  /** Inicio de la sesión local (ISO), para comparar con `sesiones_revocadas_en`. */
  inicioSesion?: () => Promise<string | undefined>;
  enLinea?: () => boolean;
}

/** Espera exponencial: 2 s, 4 s, 8 s ... hasta 5 min. */
export function esperaReintento(intentos: number): number {
  return Math.min(ESPERA_MAX_MS, ESPERA_BASE_MS * 2 ** Math.max(0, intentos - 1));
}

function mensajeRechazo(item: ItemOutbox, err: ErrorApi): string {
  if (err.codigo === '23505' && item.tabla === 'pagos') return MENSAJE_REFERENCIA_DUPLICADA;
  if (err.codigo === '23514' && item.tabla === 'gastos') {
    return 'Este gasto supera el tope y necesita la foto del recibo.';
  }
  if (err.estado === 403) return 'No tienes permiso para registrar esto. Habla con tu supervisor.';
  return err.message || 'El servidor rechazó este registro.';
}

export class Sincronizador {
  private readonly db: KuadraDB;
  private readonly api: ApiKuadra;
  private readonly reloj: Reloj;
  private enVuelo: Promise<ResultadoSync> | null = null;
  private readonly oyentes = new Set<() => void>();
  estado: EstadoSync = 'inactivo';
  /** La sesión murió: nada se envía hasta reconectar. Se deduce de nuevo tras recargar. */
  reconectar = false;
  private suspendido = false;

  constructor(private readonly op: OpcionesSync) {
    this.db = op.db;
    this.api = op.api;
    this.reloj = op.reloj ?? relojSistema;
  }

  suscribir(cb: () => void): () => void {
    this.oyentes.add(cb);
    return () => this.oyentes.delete(cb);
  }

  private poner(e: EstadoSync) {
    this.estado = e;
    this.avisar();
  }

  private avisar() {
    this.oyentes.forEach((cb) => cb());
  }

  /** No hay que enviar nada: falta reconectar o se está cambiando el PIN. */
  get detenida(): boolean {
    return this.reconectar || this.suspendido;
  }

  private ponerReconectar(v: boolean) {
    if (this.reconectar === v) return;
    this.reconectar = v;
    this.avisar();
  }

  /** Hay una sesión nueva (o ya no hay ninguna guardada). */
  conectado(): void {
    this.ponerReconectar(false);
  }

  /** La sesión murió: solo se borra si el servidor confirma que la revocaron. */
  async sesionMuerta(): Promise<'revocada' | 'reconectar'> {
    if (await this.op.revocada?.()) {
      this.poner('error');
      this.op.alSesionInvalida?.();
      return 'revocada';
    }
    this.ponerReconectar(true);
    return 'reconectar';
  }

  /** Detiene la sincronización y espera la que esté en curso. Devuelve cómo reanudarla. */
  async suspender(): Promise<() => void> {
    this.suspendido = true;
    await this.enVuelo?.catch(() => undefined);
    return () => {
      this.suspendido = false;
    };
  }

  /**
   * Corre algo que retira registros de la cola sin ningún envío a la vez: si uno va en camino, se
   * espera a saber si llegó. Así nunca se borra del teléfono un cobro que el servidor ya tiene.
   */
  async sinEnviar<T>(accion: () => Promise<T>): Promise<T> {
    let tope: ReturnType<typeof setTimeout> | undefined;
    const demora = new Promise<'demora'>((listo) => {
      tope = setTimeout(() => listo('demora'), TOPE_ESPERA_ENVIO_MS);
    });
    const espera = this.suspender();
    try {
      if ((await Promise.race([espera, demora])) === 'demora') {
        throw new ErrorNegocio(MENSAJE_ENVIANDO);
      }
      return await accion();
    } finally {
      clearTimeout(tope);
      this.suspendido = false;
    }
  }

  private enLinea(): boolean {
    return this.op.enLinea
      ? this.op.enLinea()
      : typeof navigator === 'undefined' || navigator.onLine;
  }

  /**
   * Un ciclo: sube la cola (fase 1) y vuelve a descargar la ruta. Si ya hay uno en curso,
   * devuelve ese mismo (dos disparos seguidos no duplican nada).
   * `forzar` ignora la espera de reintento (p. ej. al volver la señal).
   * `descargar` obliga a descargar aunque no se haya subido nada.
   */
  sincronizar(opc: { forzar?: boolean; descargar?: boolean } = {}): Promise<ResultadoSync> {
    if (this.enVuelo) return this.enVuelo;
    this.enVuelo = this.ciclo(opc).finally(() => {
      this.enVuelo = null;
    });
    return this.enVuelo;
  }

  /**
   * Envía lo recién guardado sin esperar el siguiente minuto. Si ya hay un envío en curso, su lista
   * es anterior: se espera y se hace otro. Respeta la espera de reintento.
   */
  async enviarYa(): Promise<void> {
    await this.enVuelo?.catch(() => undefined);
    if (!this.detenida) await this.sincronizar();
  }

  /** Espera la sincronización en curso (pudo empezar antes del cambio) y descarga de nuevo. */
  async descargarFresca(): Promise<ResultadoSync> {
    await this.enVuelo?.catch(() => undefined);
    return this.sincronizar({ forzar: true, descargar: true });
  }

  private async ciclo(opc: { forzar?: boolean; descargar?: boolean }): Promise<ResultadoSync> {
    const r: ResultadoSync = {
      subidos: 0,
      rechazados: 0,
      reintentos: 0,
      descargado: false,
      pausada: false,
      sesionInvalida: false,
      reconectar: false,
    };
    if (this.suspendido) return r;
    if (!this.enLinea()) {
      this.poner('sin_conexion');
      return r;
    }
    if (this.reconectar) {
      // No se reintenta la cola: solo se pregunta si entretanto revocaron la sesión.
      await this.muerta(r);
      return r;
    }
    this.poner('sincronizando');
    try {
      // Con la cola en pausa primero se pregunta si el plan ya se reactivó.
      if (await colaPausada(this.db)) {
        await this.descargar(r);
        if (r.sesionInvalida || r.reconectar) return r;
        if (await colaPausada(this.db)) {
          r.pausada = true;
          this.poner('inactivo');
          await this.fase2Imagenes(opc.forzar ?? false, r);
          return r;
        }
      }
      const reintentosMapa = await this.subirCola(opc.forzar ?? false, r);
      if (r.sesionInvalida || r.reconectar) return r;
      // Si algo falló por red/5xx no se descarga: el estado local sigue siendo el más fresco.
      // Lo del mapa no cuenta: la descarga conserva lo que siga pendiente.
      const cambio = r.subidos > 0 || r.rechazados > 0 || r.pausada || opc.descargar;
      if (r.reintentos === reintentosMapa && cambio) {
        await this.descargar(r);
        if (r.sesionInvalida) return r;
      }
      this.poner(r.reintentos > 0 ? 'error' : 'inactivo');
      // Fase 2: las fotos van después de los datos y no afectan el resultado de la fase 1.
      await this.fase2Imagenes(opc.forzar ?? false, r);
    } catch (err) {
      if (err instanceof ErrorBaseBloqueada) {
        // Se bloqueó a mitad: nada se marca ni se pierde; sigue al desbloquear.
        this.poner('inactivo');
      } else if (err instanceof ErrorApi && err.noAutorizado) {
        if ((await this.sesionViva()) === false) await this.muerta(r);
        else this.poner('error');
      } else {
        this.poner(err instanceof ErrorApi && err.estado === 0 ? 'sin_conexion' : 'error');
      }
    }
    return r;
  }

  private invalidar(r: ResultadoSync) {
    r.sesionInvalida = true;
    this.poner('error');
    this.op.alSesionInvalida?.();
  }

  private async muerta(r: ResultadoSync): Promise<void> {
    if ((await this.sesionMuerta()) === 'revocada') r.sesionInvalida = true;
    else {
      r.reconectar = true;
      this.poner('inactivo');
    }
  }

  /** `false`: la sesión murió. `null`: no se puede saber (sin red o servidor caído). */
  private async sesionViva(): Promise<boolean | null> {
    try {
      return (await this.api.refrescarSesion()) !== null;
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------ fase 1 (JSON)
  /**
   * Primero el dinero y lo demás; al final los cambios del mapa, para que nunca frenen un pago.
   * Devuelve cuántos reintentos corresponden al mapa.
   */
  private async subirCola(forzar: boolean, r: ResultadoSync): Promise<number> {
    const pendientes = await this.db.outbox.where('estado').equals('pendiente').sortBy('seq');
    const resto = pendientes.filter((i) => !esDeMapa(i.tabla));
    if (!(await this.subirGrupo(resto, forzar, r))) return 0;
    const antes = r.reintentos;
    await this.subirGrupo(
      pendientes.filter((i) => esDeMapa(i.tabla)),
      forzar,
      r,
    );
    return r.reintentos - antes;
  }

  /** false si hubo que detenerse (reintento o sesión muerta). */
  private async subirGrupo(
    grupo: ItemOutbox[],
    forzar: boolean,
    r: ResultadoSync,
  ): Promise<boolean> {
    for (const item of grupo) {
      if (!forzar && item.proximo_intento > this.reloj.ahora()) {
        r.reintentos += 1; // aún en espera: tampoco se salta el orden
        return false;
      }
      const resultado = await this.subirItem(item);
      if (resultado === 'subido') r.subidos += 1;
      else if (resultado === 'rechazado') r.rechazados += 1;
      else if (resultado === 'pausada') {
        // Nada se marca ni se borra: todo espera a que el plan se reactive.
        await pausarCola(this.db);
        r.pausada = true;
        return false;
      } else if (resultado === 'reintento') {
        r.reintentos += 1;
        return false; // probablemente no hay red: se conserva el orden y se espera
      } else {
        await this.muerta(r);
        return false;
      }
    }
    return true;
  }

  private async subirItem(
    item: ItemOutbox,
    yaRefrescado = false,
  ): Promise<'subido' | 'rechazado' | 'reintento' | 'muerta' | 'pausada'> {
    try {
      await this.enviar(item);
    } catch (err) {
      if (!(err instanceof ErrorApi)) throw err;
      if (err.noAutorizado) {
        const viva = yaRefrescado ? null : await this.sesionViva();
        if (viva === false) return 'muerta';
        if (viva) return this.subirItem(item, true);
        // Sin red o servidor caído: nada se da por muerto ni se marca.
        return 'reintento';
      }
      if (esSuscripcionVencida(err)) return 'pausada';
      // PGRST202: el servidor aún no tiene las funciones del mapa; se conserva el cambio.
      if (err.transitorio || (esDeMapa(item.tabla) && err.codigo === 'PGRST202')) {
        const intentos = item.intentos + 1;
        await this.db.outbox.update(item.seq as number, {
          intentos,
          proximo_intento: this.reloj.ahora() + esperaReintento(intentos),
          mensaje:
            err.estado === 0
              ? 'Sin conexión: se reintentará.'
              : 'El servidor no responde: se reintentará.',
        });
        return 'reintento';
      }
      if (esDeMapa(item.tabla)) await this.descartarDeMapa(item, err);
      else await this.marcar(item, 'rechazado', mensajeRechazo(item, err));
      return 'rechazado';
    }
    // ¿Se deshizo el cobro mientras viajaba? Entonces el servidor ya lo tiene: se anula.
    const sigue = await this.db.outbox.get(item.seq as number);
    if (!sigue) {
      if (item.tabla === 'pagos') {
        await this.api
          .rpc('anular_pago', {
            p_pago_id: String(item.fila.id),
            p_motivo: 'Deshecho antes de sincronizar',
          })
          .catch(() => undefined);
      }
      return 'subido';
    }
    await this.marcar(item, 'subido');
    return 'subido';
  }

  /** Entregas y precierre van por función del servidor; lo demás, inserción idempotente. */
  private async enviar(item: ItemOutbox): Promise<void> {
    if (item.tabla === 'precierre') {
      const { p_sesion_id, p_efectivo_declarado, p_id, p_creado_en } = item.fila;
      await this.api.rpc('precerrar_caja', {
        p_sesion_id,
        p_efectivo_declarado,
        p_id,
        p_creado_en,
      });
    } else if (item.tabla === 'plan_ruta') {
      const { ruta_id, plan, cliente_en } = item.fila;
      const res = (await this.api.rpc('guardar_plan_ruta', {
        p: { ruta_id, plan, cliente_en },
      })) as RespuestaPlan | null;
      if (res?.guardado === false) await this.tomarPlanDelServidor(item, res);
    } else if (item.tabla === 'ubicacion_cliente') {
      const { cliente_id, p_lat, p_lng } = item.fila;
      await this.api.rpc('fijar_ubicacion_cliente', { p_cliente_id: cliente_id, p_lat, p_lng });
    } else if (item.tabla === 'movimientos_caja') {
      await this.api.rpc('registrar_movimiento_caja', { p: item.fila });
    } else {
      await this.api.insertar(item.tabla, [item.fila]);
    }
  }

  private async tomarPlanDelServidor(item: ItemOutbox, res: RespuestaPlan): Promise<void> {
    await this.db.transaction('rw', [this.db.outbox, this.db.meta], async () => {
      // Si mientras viajaba se guardó otro, ese todavía tiene que enviarse.
      if (!(await this.db.outbox.get(item.seq as number))) return;
      await this.db.guardarMeta(
        'plan_ruta',
        res.plan
          ? ({ plan: res.plan, actualizado_en: res.plan_actualizado_en } satisfies PlanLocal)
          : null,
      );
      await this.avisarEnMapa('Había un orden más reciente guardado: se usa ese.');
    });
  }

  /** Un rechazo del mapa no queda como registro rechazado: se avisa en la página del mapa. */
  private async descartarDeMapa(item: ItemOutbox, err: ErrorApi): Promise<void> {
    await this.db.transaction('rw', [this.db.outbox, this.db.meta], async () => {
      if (!(await this.db.outbox.get(item.seq as number))) return;
      await this.db.outbox.delete(item.seq as number);
      const que = item.tabla === 'plan_ruta' ? 'el cambio de la ruta' : 'la ubicación';
      await this.avisarEnMapa(`El servidor no aceptó ${que}: ${err.message}`);
    });
  }

  private async avisarEnMapa(texto: string): Promise<void> {
    const avisos = (await this.db.leerMeta<string[]>('avisos_mapa')) ?? [];
    if (!avisos.includes(texto)) await this.db.guardarMeta('avisos_mapa', [...avisos, texto]);
  }

  private async marcar(item: ItemOutbox, estado: 'subido' | 'rechazado', mensaje?: string) {
    const id = String(item.fila.id);
    const sync: EstadoSyncPago = estado;
    await this.db.transaction(
      'rw',
      [this.db.outbox, this.db.pagos, this.db.gastos, this.db.novedades, this.db.movimientos],
      async () => {
        await this.db.outbox.update(item.seq as number, { estado, mensaje: mensaje ?? '' });
        const cambios = { estado: sync, mensaje: mensaje ?? '' };
        if (item.tabla === 'pagos') await this.db.pagos.update(id, cambios);
        if (item.tabla === 'gastos') await this.db.gastos.update(id, cambios);
        if (item.tabla === 'novedades_cliente') await this.db.novedades.update(id, cambios);
        if (item.tabla === 'movimientos_caja') await this.db.movimientos.update(id, cambios);
      },
    );
  }

  /** Fase 2 (segundo plano): subir fotos a Storage, con reintento. */
  private async fase2Imagenes(forzar: boolean, r: ResultadoSync): Promise<void> {
    const fotos = await this.db.fotos.where('estado').equals('pendiente').toArray();
    for (const foto of fotos) {
      if (this.db.bloqueada) return;
      if (!forzar && foto.proximo_intento > this.reloj.ahora()) continue;
      const registro = await this.db.outbox.where('clave').equals(foto.clave).first();
      if (registro?.estado === 'pendiente') continue; // primero el registro
      if (registro?.estado === 'rechazado') continue; // se borra al descartarlo
      try {
        await this.api.subirArchivo(
          foto.path,
          new Blob([foto.datos as Uint8Array<ArrayBuffer>], { type: foto.tipo }),
        );
        await this.db.fotos.delete(foto.path);
      } catch (err) {
        if (!(err instanceof ErrorApi)) throw err;
        if (esSuscripcionVencida(err)) return;
        // Sin sesión, Storage responde 400/403: no puede gastar intentos ni rechazar la foto.
        if ([400, 401, 403].includes(err.estado)) {
          const viva = await this.sesionViva();
          if (viva === false) await this.muerta(r);
          if (!viva) return;
        }
        const intentos = foto.intentos + 1;
        const definitivo = !err.transitorio && !err.noAutorizado && intentos >= 5;
        await this.db.fotos.update(foto.path, {
          intentos,
          estado: definitivo ? 'rechazada' : 'pendiente',
          proximo_intento: this.reloj.ahora() + esperaReintento(intentos),
        });
        if (err.transitorio || err.noAutorizado) return;
      }
    }
  }

  /** Espera el ciclo en curso (si hay) y hace uno nuevo que vuelve a descargar la ruta. */
  async refrescar(): Promise<ResultadoSync> {
    if (this.enVuelo) await this.enVuelo;
    return this.sincronizar({ forzar: true, descargar: true });
  }

  /**
   * Sondeo liviano: si la oficina registró pagos o se rechazó alguno desde la última descarga,
   * vuelve a descargar la ruta.
   */
  async revisarNovedades(): Promise<boolean> {
    if (!this.enLinea() || this.detenida) return false;
    const contexto = await this.db.leerMeta<ContextoActivo>('contexto');
    const ultima = await this.db.leerMeta<string>('ultima_descarga');
    if (!contexto?.ruta_id || !ultima) return false;
    // Margen para registros cuya transacción empezó antes de la última descarga.
    const desde = new Date(Date.parse(ultima) - 120_000).toISOString();
    let n: NovedadesRuta;
    try {
      n = (await this.api.rpc('novedades_ruta', {
        p_ruta_id: contexto.ruta_id,
        p_desde: desde,
      })) as NovedadesRuta;
    } catch {
      return false;
    }
    const conocidos = new Set((await this.db.pagos.toArray()).map((p) => p.id));
    const vistos = new Set(
      ((await this.db.leerMeta<Array<{ id: string }>>('rechazos')) ?? []).map((x) => x.id),
    );
    const hay =
      n.pagos_oficina.some((p) => !conocidos.has(p.id)) ||
      n.rechazos.some((x) => !vistos.has(x.id));
    if (hay) await this.sincronizar({ descargar: true });
    return hay;
  }

  // --------------------------------------------------------------- descarga
  private async descargar(r: ResultadoSync): Promise<void> {
    const contexto = await this.db.leerMeta<ContextoActivo>('contexto');
    // Una empresa sin rutas no tiene nada que descargar (solo se revisa su plan).
    if (!contexto?.ruta_id) {
      if (contexto && (await this.planPendiente())) {
        const org = (await this.api.mis_contextos()).find((o) => o.org_id === contexto.org_id);
        if (org) await guardarSuscripcion(this.db, contexto.org_id, org.suscripcion);
      }
      return;
    }
    const datos = await this.api.descargar_ruta(contexto.ruta_id);
    const inicio = await this.op.inicioSesion?.();
    const revocada = datos.perfil?.sesiones_revocadas_en;
    if (revocada && inicio && revocada > inicio) {
      this.invalidar(r);
      return;
    }
    await reemplazarEstado(this.db, datos);
    r.descargado = true;
  }

  /** El plan figura vencido o la cola está en pausa: hay que volver a preguntar. */
  private async planPendiente(): Promise<boolean> {
    const s = await this.db.leerMeta<Suscripcion | null>('suscripcion');
    return bloqueada(s) || (await colaPausada(this.db));
  }

  // ----------------------------------------------------------- automático
  /**
   * Dispara la sincronización al recuperar la conexión, al volver a la app y cada 60 s si hay
   * pendientes. Devuelve la función que lo detiene.
   */
  iniciarAutomatico(intervaloMs = INTERVALO_AUTOMATICO_MS): () => void {
    const alConectar = () => void this.sincronizar({ forzar: true, descargar: true });
    const alVolver = () => {
      if (document.visibilityState === 'visible') void this.sincronizar({ descargar: true });
    };
    window.addEventListener('online', alConectar);
    document.addEventListener('visibilitychange', alVolver);
    const reloj = window.setInterval(() => {
      // Con la sesión muerta no se reintenta en bucle: basta al volver la señal o a la app.
      if (this.detenida) return;
      void Promise.all([
        this.db.outbox.where('estado').equals('pendiente').toArray(),
        this.db.fotos.where('estado').equals('pendiente').count(),
        this.planPendiente(),
      ])
        .then(([registros, fotos, plan]) => {
          // Solo lectura: aunque no haya nada en cola, así se entera de la reactivación.
          if (plan) {
            if (document.visibilityState === 'visible') void this.sincronizar({ descargar: true });
            return;
          }
          if (registros.length + fotos > 0) void this.sincronizar();
          // Un cambio del mapa que sigue en cola no apaga el sondeo de la oficina.
          const soloMapa = fotos === 0 && registros.every((i) => esDeMapa(i.tabla));
          if (soloMapa && document.visibilityState === 'visible') {
            void this.revisarNovedades().catch(ignorarBloqueo);
          }
        })
        .catch(ignorarBloqueo);
    }, intervaloMs);
    return () => {
      window.removeEventListener('online', alConectar);
      document.removeEventListener('visibilitychange', alVolver);
      window.clearInterval(reloj);
    };
  }
}

/**
 * Reemplaza el estado local con lo descargado, conservando lo pendiente de subir.
 * Las cuotas guardan SOLO el estado del servidor: el saldo provisional se calcula al leer,
 * aplicando los pagos pendientes encima (saldo.ts).
 */
export async function reemplazarEstado(db: KuadraDB, d: DescargaRuta): Promise<void> {
  await db.transaction('rw', db.tablasDeDatos, async () => {
    const enCola = await db.outbox.toArray();
    const clientesPend = new Set(
      enCola
        .filter((i) => i.tabla === 'clientes' && i.estado !== 'subido')
        .map((i) => String(i.fila.id)),
    );
    const locales = (await db.clientes.toArray()).filter((c) => c.local && clientesPend.has(c.id));

    await db.clientes.clear();
    await db.clientes.bulkPut(d.clientes.map((c) => prepararCliente(c)));
    const ids = new Set(d.clientes.map((c) => c.id));
    await db.clientes.bulkPut(locales.filter((c) => !ids.has(c.id)));
    // Ubicaciones fijadas aquí y aún sin enviar.
    for (const i of enCola) {
      if (i.tabla !== 'ubicacion_cliente' || i.estado !== 'pendiente') continue;
      await db.clientes.update(String(i.fila.cliente_id), {
        lat: Number(i.fila.p_lat),
        lng: Number(i.fila.p_lng),
      });
    }
    // Plan de visitas: el pendiente de este teléfono manda. Si la ruta descargada no trae la
    // columna (servidor sin la migración), se deja el local.
    const ruta = d.ruta as Record<string, unknown>;
    const planSinEnviar = enCola.some((i) => i.tabla === 'plan_ruta' && i.estado === 'pendiente');
    if ('plan_visitas' in ruta && !planSinEnviar) {
      await db.guardarMeta(
        'plan_ruta',
        ruta.plan_visitas
          ? {
              plan: ruta.plan_visitas,
              actualizado_en: (ruta.plan_actualizado_en as string | null) ?? null,
            }
          : null,
      );
    }

    await db.creditos.clear();
    await db.creditos.bulkPut(d.creditos);
    await db.cuotas.clear();
    await db.cuotas.bulkPut(
      d.cuotas.map((c) => ({ ...c, pagado: c.pagado ?? c.valor - (c.saldo ?? 0) })),
    );
    await db.plantillas.clear();
    await db.plantillas.bulkPut(d.plantillas ?? []);

    await db.guardarMeta('org', d.org);
    await guardarSuscripcion(db, d.org.id, d.suscripcion);
    // Un precierre hecho aquí y aún sin enviar manda sobre lo que diga el servidor.
    const precierre = enCola.find(
      (i) =>
        i.tabla === 'precierre' &&
        i.estado === 'pendiente' &&
        i.fila.p_sesion_id === d.sesion_abierta?.id,
    );
    await db.guardarMeta(
      'sesion_caja',
      d.sesion_abierta && precierre
        ? {
            ...d.sesion_abierta,
            estado: 'precerrada',
            efectivo_declarado: Number(precierre.fila.p_efectivo_declarado),
            precierre_local: true,
          }
        : (d.sesion_abierta ?? null),
    );
    await db.guardarMeta('movimientos_servidor', d.movimientos_sesion ?? []);
    await db.guardarMeta('gastos_servidor', d.gastos_sesion ?? []);
    await db.guardarMeta('sesion_cerrada', d.sesion_cerrada ?? null);
    await db.guardarMeta('tope_gasto', d.tope_gasto ?? null);
    await db.movimientos.filter((m) => m.estado === 'subido').delete();
    await db.guardarMeta('ultima_descarga', d.generado_en);
    await db.guardarMeta('rechazos', d.rechazos ?? []);

    // Pagos: lo que ya subimos se reemplaza por la versión del servidor; lo pendiente se queda.
    await db.pagos.filter((p) => p.estado === 'subido' || p.base_servidor).delete();
    const pendientes = new Set((await db.pagos.toArray()).map((p) => p.id));
    const unicos = new Map([...d.pagos_sesion, ...(d.pagos_oficina ?? [])].map((p) => [p.id, p]));
    const delServidor: PagoLocal[] = [...unicos.values()]
      .filter((p) => !pendientes.has(p.id))
      .map((p) => ({
        ...(p as PagoLocal),
        estado: 'subido' as const,
        base_servidor: true,
        creado_ms: Date.parse(String(p.client_created_at ?? '')) || 0,
      }));
    await db.pagos.bulkPut(delServidor);

    // Lo que se subió en este ciclo ya está dentro de lo descargado.
    await db.outbox.where('estado').equals('subido').delete();
  });
}
