import { ErrorApi } from './api';
import type { ApiKuadra } from './api';
import type { KuadraDB } from './db';
import { ignorarBloqueo } from '../seguridad/cifradoLocal';
import { relojSistema } from './reloj';
import type { Reloj } from './reloj';
import { colaPausada, esSuscripcionVencida, pausarCola } from './suscripcion';
import { esperaReintento } from './sync';
import type { DecisionPendiente } from './tipos';

/** Tiempo para deshacer antes de enviar la decisión (en el servidor es irreversible). */
export const PLAZO_DESHACER_MS = 5_000;

export const MOTIVOS_RECHAZO = [
  'No ingresó al banco',
  'Comprobante adulterado',
  'Monto incorrecto',
] as const;

export interface NuevaDecision {
  pago_id: string;
  aprobar: boolean;
  motivo?: string;
  /** Reintegro confirmado al rechazar con la caja cerrada (0 = sin movimiento, con motivo). */
  reintegro?: number;
  motivo_sin_reintegro?: string;
  cliente: string;
  monto: number;
}

export interface OpcionesCola {
  db: KuadraDB;
  api: ApiKuadra;
  reloj?: Reloj;
  /** Se llama al terminar una tanda en la que se rechazó algún pago. */
  alRechazar?: () => void;
  /** Verdadero si no hay que enviar (falta reconectar la cuenta o se está cambiando el PIN). */
  detenida?: () => boolean;
  /** La sesión ya no sirve: se decide si se borra o se pide reconectar. */
  alSesionMuerta?: () => void;
}

/**
 * Cola de decisiones de verificación: cada una espera PLAZO_DESHACER_MS y luego llama a
 * `verificar_pago`. Vive en IndexedDB, así que sobrevive a una recarga.
 */
export class ColaDecisiones {
  /** Pagos ya resueltos en el servidor durante esta sesión de la app. */
  readonly aplicadas = new Set<string>();
  /** Último error definitivo, para mostrarlo en la bandeja. */
  ultimoError: string | null = null;
  private readonly enviando = new Set<string>();
  private readonly canceladas = new Set<string>();
  /** Envíos sin respuesta: el servidor pudo aplicarlos aunque no se haya alcanzado a anotar. */
  private readonly inciertas = new Set<string>();
  private readonly oyentes = new Set<() => void>();
  private readonly reloj: Reloj;
  private enVuelo: Promise<void> | null = null;
  private orden = 0;

  constructor(private readonly op: OpcionesCola) {
    this.reloj = op.reloj ?? relojSistema;
  }

  suscribir(cb: () => void): () => void {
    this.oyentes.add(cb);
    return () => this.oyentes.delete(cb);
  }

  private avisar() {
    this.oyentes.forEach((cb) => cb());
  }

  async agregar(d: NuevaDecision): Promise<void> {
    const motivo = d.aprobar ? null : (d.motivo?.trim() ?? '');
    if (!d.aprobar && !motivo) throw new Error('El motivo de rechazo es obligatorio.');
    const ahora = this.reloj.ahora();
    // Creciente aunque dos decisiones caigan en el mismo milisegundo o se recargue la app.
    this.orden = Math.max(ahora, this.orden + 1);
    this.canceladas.delete(d.pago_id);
    this.ultimoError = null;
    await this.op.db.decisiones.put({
      pago_id: d.pago_id,
      aprobar: d.aprobar,
      motivo,
      reintegro: d.reintegro,
      motivo_sin_reintegro: d.motivo_sin_reintegro,
      cliente: d.cliente,
      monto: d.monto,
      orden: this.orden,
      vence_ms: ahora + PLAZO_DESHACER_MS,
      intentos: 0,
    });
  }

  /**
   * Quita una decisión que aún no se ha enviado (por defecto, la última).
   * Devuelve la decisión deshecha, o null si ya no se puede. `alQuitar` corre justo antes de
   * borrarla, para que la pantalla ya esté en su lugar cuando la lista se entere.
   */
  async deshacer(
    pagoId?: string,
    alQuitar?: (d: DecisionPendiente) => void,
  ): Promise<DecisionPendiente | null> {
    const todas = await this.op.db.decisiones.orderBy('orden').toArray();
    const d = pagoId ? todas.find((x) => x.pago_id === pagoId) : todas[todas.length - 1];
    // Con un intento fallido previo no se sabe si el servidor la aplicó: no se deshace.
    if (!d || d.intentos > 0 || this.inciertas.has(d.pago_id) || this.enviando.has(d.pago_id)) {
      return null;
    }
    this.canceladas.add(d.pago_id);
    alQuitar?.(d);
    await this.op.db.decisiones.delete(d.pago_id);
    return d;
  }

  /** Envía, en orden, las decisiones cuyo plazo ya pasó. */
  procesar(): Promise<void> {
    if (!this.enVuelo) {
      // Si la app se bloquea a mitad, la decisión queda guardada y se reenvía al desbloquear.
      this.enVuelo = this.enviarVencidas()
        .catch(ignorarBloqueo)
        .finally(() => {
          this.enVuelo = null;
        });
    }
    return this.enVuelo;
  }

  private async enviarVencidas(): Promise<void> {
    // Con el plan vencido las decisiones esperan; la sincronización levanta la pausa.
    if (this.op.detenida?.() || (await colaPausada(this.op.db))) return;
    const todas = await this.op.db.decisiones.orderBy('orden').toArray();
    let rechazos = 0;
    for (const { pago_id } of todas) {
      this.enviando.add(pago_id);
      try {
        const d = await this.op.db.decisiones.get(pago_id);
        if (!d || this.canceladas.has(pago_id) || d.vence_ms > this.reloj.ahora()) continue;
        try {
          await this.op.api.rpc('verificar_pago', {
            p_pago_id: d.pago_id,
            p_aprobar: d.aprobar,
            p_motivo: d.motivo,
            ...(d.reintegro === undefined ? {} : { p_reintegro: d.reintegro }),
            ...(d.motivo_sin_reintegro ? { p_motivo_sin_reintegro: d.motivo_sin_reintegro } : {}),
          });
          this.aplicadas.add(d.pago_id);
          if (!d.aprobar) rechazos += 1;
        } catch (err) {
          if (!(err instanceof ErrorApi)) throw err;
          if (esSuscripcionVencida(err)) {
            await pausarCola(this.op.db);
            this.avisar();
            break; // no se aplicó ni se descarta
          }
          if (err.noAutorizado) {
            const tokens = await this.op.api.refrescarSesion().catch(() => undefined);
            // Sesión muerta: la decisión espera a que se reconecte, sin gastar intentos.
            if (tokens === null) {
              this.op.alSesionMuerta?.();
              break;
            }
          }
          if (err.transitorio || err.noAutorizado) {
            this.inciertas.add(d.pago_id);
            const intentos = d.intentos + 1;
            await this.op.db.decisiones.update(d.pago_id, {
              intentos,
              vence_ms: this.reloj.ahora() + esperaReintento(intentos),
            });
            this.avisar();
            break; // sin red: se conserva el orden
          }
          this.ultimoError = `No se pudo ${d.aprobar ? 'aprobar' : 'rechazar'} el pago de ${d.cliente}: ${err.message}`;
          // Ya resuelto por otra persona: no vuelve a la bandeja.
          if (/pendiente de verificacion/i.test(err.message)) this.aplicadas.add(d.pago_id);
        }
        await this.op.db.decisiones.delete(d.pago_id);
        this.avisar();
      } finally {
        this.enviando.delete(pago_id);
      }
    }
    if (rechazos > 0) this.op.alRechazar?.();
  }

  iniciar(cadaMs = 250): () => void {
    void this.procesar();
    const t = window.setInterval(() => void this.procesar(), cadaMs);
    return () => window.clearInterval(t);
  }
}
