/** Lógica de la página del mapa que no depende de la librería de mapas. */
import { aplicarOrden } from '@kuadra/dominio';
import { visitaPorDefecto } from './ruta';
import type { FilaRuta } from './ruta';
import type { PlanVisitas } from './tipos';

export const MAXIMO_PLAN = 2000;

/** Reemplaza, en su mismo lugar, las paradas de hoy dentro del orden guardado (que incluye otras). */
export function fusionarOrden(guardado: readonly string[], hoy: readonly string[]): string[] {
  const deHoy = new Set(hoy);
  let i = 0;
  const salida = guardado.map((id) => (deHoy.has(id) ? hoy[i++]! : id));
  return [...salida, ...hoy.slice(i)].slice(0, MAXIMO_PLAN);
}

export function conOrdenDeHoy(plan: PlanVisitas, hoy: readonly string[]): PlanVisitas {
  return { ...plan, orden: fusionarOrden(plan.orden, hoy) };
}

/** Sube (-1) o baja (+1) una parada dentro de las de hoy. */
export function moverParada(
  plan: PlanVisitas,
  idsHoy: readonly string[],
  id: string,
  paso: -1 | 1,
): PlanVisitas {
  const orden = aplicarOrden(idsHoy, plan.orden);
  const i = orden.indexOf(id);
  const j = i + paso;
  if (i < 0 || j < 0 || j >= orden.length) return plan;
  [orden[i], orden[j]] = [orden[j]!, orden[i]!];
  return conOrdenDeHoy(plan, orden);
}

/** Incluye o quita a un cliente de las visitas de hoy. La selección de otro día se descarta. */
export function conSeleccion(
  plan: PlanVisitas,
  hoy: string,
  fila: FilaRuta,
  visitar: boolean,
): PlanVisitas {
  const previa = plan.seleccion?.fecha === hoy ? plan.seleccion : null;
  const id = fila.cliente.id;
  const sin = (l: string[] | undefined) => (l ?? []).filter((x) => x !== id);
  const incluidos = sin(previa?.incluidos);
  const excluidos = sin(previa?.excluidos);
  if (visitar && !visitaPorDefecto(fila)) incluidos.push(id);
  if (!visitar && visitaPorDefecto(fila)) excluidos.push(id);
  return { ...plan, seleccion: { fecha: hoy, incluidos, excluidos } };
}

export type EstadoPin = 'cobrado' | 'mora' | 'pendiente';

export function estadoPin(f: FilaRuta): EstadoPin {
  if (f.pagosHoy.length > 0 && !f.porCobrarHoy) return 'cobrado';
  return f.diasMora > 0 ? 'mora' : 'pendiente';
}

export const TEXTO_PIN: Record<EstadoPin, string> = {
  cobrado: 'cobrado',
  mora: 'en mora',
  pendiente: 'pendiente',
};

export function distanciaTxt(metros: number): string {
  if (metros < 1000) return `${Math.round(metros)} m`;
  return `${(metros / 1000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} km`;
}

export const enlaceGoogleMaps = (lat: number, lng: number) =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

export const enlaceWaze = (lat: number, lng: number) =>
  `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`;

// ------------------------------------------------------------- preferencia de la lista
export type OrdenLista = 'mio' | 'mora';
const CLAVE_ORDEN = 'kuadra.orden_ruta';

export function leerOrdenLista(): OrdenLista {
  try {
    return window.localStorage.getItem(CLAVE_ORDEN) === 'mora' ? 'mora' : 'mio';
  } catch {
    return 'mio';
  }
}

export function guardarOrdenLista(orden: OrdenLista): void {
  try {
    window.localStorage.setItem(CLAVE_ORDEN, orden);
  } catch {
    // Sin almacenamiento: la elección dura lo que dure la pantalla.
  }
}
