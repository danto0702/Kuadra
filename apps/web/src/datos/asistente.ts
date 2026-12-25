/**
 * «Tu ruta ahora»: visitas que faltan, ritmo del día y textos. Lógica pura.
 * Una visita de hoy (parada de `paradasDeHoy`) queda hecha si el cliente tiene hoy un cobro en la
 * calle vigente o una novedad registrada en este teléfono. Lo pagado en la oficina no es visita.
 */
import { conComprobante } from './saldo';
import { paradasDeHoy } from './ruta';
import type { FilaRuta } from './ruta';
import { hoyISO } from './reloj';
import type { NovedadLocal, OrgConfig, PagoLocal, PlanVisitas } from './tipos';

export const MINUTOS_MIN = 1;
export const MINUTOS_MAX = 240;
/** Menos que esto entre dos gestiones es una ráfaga (se anotaron juntas), no una visita. */
export const RAFAGA_MIN = 2;
/** Más que esto es una pausa (almuerzo, trancón, fin de jornada) y no cuenta para el ritmo. */
export const PAUSA_MAX = 45;
export const INTERVALOS_MINIMOS = 3;
/** Peso de la meta frente a la mediana: equivale a tres intervalos observados. */
const PESO_META = 3;

const minutosValidos = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= MINUTOS_MIN && (v as number) <= MINUTOS_MAX;

/** Meta de minutos por visita: la de la ruta manda sobre la de la empresa. */
export function metaDeRuta(config: OrgConfig, rutaId: string): number | null {
  const propia = config.minutos_por_visita_rutas?.[rutaId];
  if (minutosValidos(propia)) return propia;
  return minutosValidos(config.minutos_por_visita) ? config.minutos_por_visita : null;
}

export interface Gestion {
  cliente_id: string;
  ms: number;
}

/** Primera gestión de cada cliente hoy (cobros en la calle y novedades), en orden. */
export function gestionesDeHoy(
  pagos: readonly PagoLocal[],
  novedades: readonly NovedadLocal[],
  hoy: string,
  zona?: string,
): Gestion[] {
  const todas: Gestion[] = [
    ...pagos
      .filter((p) => p.origen !== 'oficina' && conComprobante(p))
      .map((p) => ({ cliente_id: p.cliente_id, ms: p.creado_ms })),
    ...novedades
      .filter((n) => n.estado !== 'rechazado')
      .map((n) => ({ cliente_id: n.cliente_id, ms: n.creado_ms })),
  ]
    .filter((g) => hoyISO(g.ms, zona) === hoy)
    .sort((a, b) => a.ms - b.ms);
  const vistos = new Set<string>();
  return todas.filter((g) => !vistos.has(g.cliente_id) && !!vistos.add(g.cliente_id));
}

export function intervalosValidos(gestiones: readonly Gestion[]): number[] {
  const salida: number[] = [];
  for (let i = 1; i < gestiones.length; i += 1) {
    const min = (gestiones[i]!.ms - gestiones[i - 1]!.ms) / 60_000;
    if (min >= RAFAGA_MIN && min <= PAUSA_MAX) salida.push(min);
  }
  return salida;
}

function mediana(valores: readonly number[]): number {
  const o = [...valores].sort((a, b) => a - b);
  const m = Math.floor(o.length / 2);
  return o.length % 2 ? o[m]! : (o[m - 1]! + o[m]!) / 2;
}

export interface Ritmo {
  /** Minutos por visita con los que se calcula; null si no hay ni meta ni datos. */
  minutos: number | null;
  /** Mediana de hoy, si hay suficientes intervalos. */
  observado: number | null;
  meta: number | null;
}

export function calcularRitmo(meta: number | null, gestiones: readonly Gestion[]): Ritmo {
  const lista = intervalosValidos(gestiones);
  const observado = lista.length >= INTERVALOS_MINIMOS ? mediana(lista) : null;
  if (observado === null) return { minutos: meta, observado, meta };
  const minutos =
    meta === null
      ? observado
      : (meta * PESO_META + observado * lista.length) / (PESO_META + lista.length);
  return { minutos, observado, meta };
}

/** Tiempo restante redondeado a 5 minutos (nunca 0 si falta algo). */
export function minutosRestantes(visitas: number, ritmo: number | null): number | null {
  if (ritmo === null) return null;
  if (visitas <= 0) return 0;
  return Math.max(5, Math.round((visitas * ritmo) / 5) * 5);
}

export function duracionTxt(min: number): string {
  if (min < 60) return `unos ${min} min`;
  const h = Math.floor(min / 60);
  const r = min % 60;
  return `${h === 1 ? 'cerca de' : 'unas'} ${h} h${r ? ` ${r} min` : ''}`;
}

export function duracionHablada(min: number): string {
  if (min < 60) return `unos ${min} minutos`;
  const h = Math.floor(min / 60);
  const r = min % 60;
  return `${h === 1 ? 'cerca de 1 hora' : `unas ${h} horas`}${r ? ` y ${r} minutos` : ''}`;
}

export interface EstadoRuta {
  total: number;
  hechas: number;
  /** Paradas pendientes en el orden vigente de la lista. */
  pendientes: FilaRuta[];
  ritmo: Ritmo;
  minutos: number | null;
  /** La mediana de hoy supera la meta en más del 15 %. */
  masLento: boolean;
}

export function estadoDeRuta(e: {
  filas: readonly FilaRuta[];
  plan: PlanVisitas | null;
  pagos: readonly PagoLocal[];
  novedades: readonly NovedadLocal[];
  hoy: string;
  zona?: string;
  meta: number | null;
}): EstadoRuta {
  const paradas = new Set(paradasDeHoy(e.filas, e.plan, e.hoy));
  const gestiones = gestionesDeHoy(e.pagos, e.novedades, e.hoy, e.zona);
  const conNovedad = new Set(
    e.novedades
      .filter((n) => n.estado !== 'rechazado' && hoyISO(n.creado_ms, e.zona) === e.hoy)
      .map((n) => n.cliente_id),
  );
  const hecha = (f: FilaRuta) =>
    conNovedad.has(f.cliente.id) || f.pagosHoy.some((p) => p.origen !== 'oficina');
  // `filas` ya viene en el orden vigente.
  const pendientes = e.filas.filter((f) => paradas.has(f) && !hecha(f));
  const ritmo = calcularRitmo(e.meta, gestiones);
  return {
    total: paradas.size,
    hechas: paradas.size - pendientes.length,
    pendientes,
    ritmo,
    minutos: minutosRestantes(pendientes.length, ritmo.minutos),
    masLento:
      ritmo.observado !== null && ritmo.meta !== null && ritmo.observado > ritmo.meta * 1.15,
  };
}

/** Nombre para decir en voz alta: sin cifras ni signo de pesos. */
export function nombreHablado(nombre: string): string {
  return nombre
    .replace(/[$\d]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lo único que Kuadra dice: visitas, tiempo y próximo cliente. Nunca valores ni mora. */
export function fraseResumen(e: EstadoRuta, proximo: string | null): string {
  if (e.total === 0) return 'Hoy no tienes visitas en tu ruta.';
  const n = e.pendientes.length;
  if (n === 0) return 'Terminaste las visitas de hoy.';
  const faltan = n === 1 ? 'Te falta 1 visita' : `Te faltan ${n} visitas`;
  const tiempo = e.minutos === null ? '' : `, ${duracionHablada(e.minutos)}`;
  const nombre = proximo ? nombreHablado(proximo) : '';
  return `${faltan}${tiempo}.${nombre ? ` Sigue ${nombre}.` : ''}`;
}
