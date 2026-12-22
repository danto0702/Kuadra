/**
 * Estado de la suscripción en el teléfono (docs/SUSCRIPCIONES.md). Se guarda lo que dicen
 * `mis_contextos` y `descargar_ruta`; sin la clave `suscripcion` (servidor anterior) todo se permite.
 */
import { ErrorApi } from './api';
import type { KuadraDB } from './db';
import { fechaCorta } from './formato';
import type { ContextoActivo } from './tipos';

export type EstadoSuscripcion = 'prueba' | 'activa' | 'gracia' | 'solo_lectura' | 'suspendida';
export type Ciclo = 'mensual' | 'anual';

export interface Suscripcion {
  org_id: string;
  estado: EstadoSuscripcion;
  tipo: 'prueba' | 'pagada';
  solo_lectura: boolean;
  vigente_desde: string;
  vigente_hasta: string;
  solo_lectura_desde: string;
  dias_restantes: number;
  plan: { codigo: string; nombre: string };
  ciclo: Ciclo | null;
  rutas_activas: number;
  rutas_limite: number;
  rutas_adicionales: number;
}

export const MENSAJE_SOLO_LECTURA =
  'La suscripción venció: puedes consultar y exportar, pero no registrar.';

/** El servidor no dejó registrar porque la suscripción venció: se pausa, nunca se rechaza. */
export function esSuscripcionVencida(err: unknown): boolean {
  return (
    err instanceof ErrorApi &&
    (err.codigo === 'KU402' || err.codigo === 'suscripcion_vencida' || err.estado === 402)
  );
}

export function bloqueada(s: Suscripcion | null | undefined): boolean {
  return !!s && (s.solo_lectura === true || s.estado === 'suspendida');
}

/** Guarda lo que dijo el servidor. Si ya se puede registrar, la cola pausada se reanuda. */
export async function guardarSuscripcion(
  db: KuadraDB,
  orgId: string,
  s: Suscripcion | null | undefined,
): Promise<void> {
  await db.guardarMeta('suscripcion', s ? { ...s, org_id: orgId } : null);
  if (!bloqueada(s)) await db.meta.delete('cola_pausada');
}

export async function pausarCola(db: KuadraDB): Promise<void> {
  const contexto = await db.leerMeta<ContextoActivo>('contexto');
  await db.guardarMeta('cola_pausada', { org_id: contexto?.org_id ?? '' });
}

export async function colaPausada(db: KuadraDB): Promise<boolean> {
  const pausa = await db.leerMeta<{ org_id: string }>('cola_pausada');
  if (!pausa) return false;
  const contexto = await db.leerMeta<ContextoActivo>('contexto');
  return !contexto || !pausa.org_id || pausa.org_id === contexto.org_id;
}

/** ¿Queda algo en este teléfono que se perdería al borrar la ruta local? */
export async function haySinSubir(db: KuadraDB): Promise<boolean> {
  if ((await db.outbox.where('estado').equals('pendiente').count()) > 0) return true;
  if ((await db.decisiones.count()) > 0) return true;
  if (await colaPausada(db)) return true;
  for (const foto of await db.fotos.where('estado').equals('pendiente').toArray()) {
    // La foto de un registro rechazado no se va a subir: se borra al descartarlo.
    const registro = await db.outbox.where('clave').equals(foto.clave).first();
    if (registro?.estado !== 'rechazado') return true;
  }
  return false;
}

export interface Aviso {
  tipo: 'prueba' | 'gracia' | 'solo_lectura';
  texto: string;
}

const DIA_MS = 86_400_000;
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((Date.parse(hasta) - Date.parse(desde)) / DIA_MS);
}

/** Solo lo necesario: prueba por terminar (5 días o menos), gracia y solo lectura. */
export function avisoSuscripcion(
  s: Suscripcion | null | undefined,
  hoy: string,
  pausada = false,
): Aviso | null {
  if (pausada || bloqueada(s)) {
    return {
      tipo: 'solo_lectura',
      texto: 'Solo lectura: puedes consultar y exportar, pero no registrar.',
    };
  }
  if (!s) return null;
  const dias = diasEntre(hoy, s.vigente_hasta);
  if (s.estado === 'gracia' || dias < 0) {
    const ultimo = new Date(Date.parse(s.solo_lectura_desde) - DIA_MS).toISOString().slice(0, 10);
    return {
      tipo: 'gracia',
      texto: `${s.tipo === 'prueba' ? 'Tu prueba' : 'Tu plan'} venció el ${fechaCorta(s.vigente_hasta)}. Puedes seguir registrando hasta el ${fechaCorta(ultimo)}.`,
    };
  }
  if (s.estado === 'prueba' && dias <= 5) {
    const cuando =
      dias === 0 ? 'hoy' : `el ${fechaCorta(s.vigente_hasta)} (quedan ${plural(dias, 'día')})`;
    return { tipo: 'prueba', texto: `Tu prueba termina ${cuando}.` };
  }
  return null;
}

export function plural(n: number, uno: string, varios = `${uno}s`): string {
  return `${n} ${n === 1 ? uno : varios}`;
}

/** Lo que espera en el teléfono mientras el plan está vencido. */
export function textoEnCola(cobros: number, otros: number): string | null {
  if (cobros > 0) {
    const extra = otros > 0 ? ` También ${plural(otros, 'registro')} más.` : '';
    return `${plural(cobros, 'cobro guardado', 'cobros guardados')} en este teléfono; se ${cobros === 1 ? 'enviará' : 'enviarán'} cuando se reactive el plan.${extra}`;
  }
  if (otros > 0) {
    return `${plural(otros, 'registro guardado', 'registros guardados')} en este teléfono; se ${otros === 1 ? 'enviará' : 'enviarán'} cuando se reactive el plan.`;
  }
  return null;
}
