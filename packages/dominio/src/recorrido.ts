/**
 * Recorrido del día: distancias en línea recta y orden de visita por cercanía.
 * Puro y determinista. No usa calles: las distancias son de haversine (igual que el SQL).
 */
export interface Punto {
  lat: number;
  lng: number;
}

export interface Parada extends Punto {
  id: string;
}

export interface OpcionesRecorrido {
  /** Punto de partida. */
  base?: Punto | null;
  /** Volver al punto de partida (solo cuenta si hay base). */
  circuito?: boolean;
}

export interface RecorridoOptimizado {
  orden: string[];
  /** Longitud del orden devuelto, en metros en línea recta. */
  metros: number;
  /** Longitud del orden de entrada. */
  metrosAntes: number;
}

const RADIO_TIERRA_M = 6_371_000;
const MEJORA_MINIMA_M = 1e-7;

export function distanciaMetros(a: Punto, b: Punto): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * RADIO_TIERRA_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function longitudRecorrido(
  puntos: readonly Punto[],
  { base = null, circuito = false }: OpcionesRecorrido = {},
): number {
  const camino = base ? [base, ...puntos] : [...puntos];
  if (base && circuito && puntos.length > 0) camino.push(base);
  let total = 0;
  for (let i = 1; i < camino.length; i += 1) total += distanciaMetros(camino[i - 1]!, camino[i]!);
  return total;
}

function exigirFinito(p: Punto, que: string): void {
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) {
    throw new RangeError(`Coordenadas no válidas en ${que}`);
  }
}

/**
 * Vecino más cercano y mejora 2-opt. Con base, el recorrido empieza en ella; sin base, la primera
 * parada de la entrada es el inicio. Si no mejora la entrada, devuelve la entrada.
 */
export function optimizarRecorrido(
  paradas: readonly Parada[],
  { base = null, circuito = false }: OpcionesRecorrido = {},
): RecorridoOptimizado {
  const vistos = new Set<string>();
  for (const p of paradas) {
    if (vistos.has(p.id)) throw new RangeError(`Parada repetida: ${p.id}`);
    vistos.add(p.id);
    exigirFinito(p, p.id);
  }
  if (base) exigirFinito(base, 'el punto de partida');

  const entrada = paradas.map((p) => p.id);
  const metrosAntes = longitudRecorrido(paradas, { base, circuito });
  const igual = { orden: entrada, metros: metrosAntes, metrosAntes };
  if (paradas.length < 2) return igual;

  // Nodo 0 = inicio fijo (la base o la primera parada). Los demás se pueden mover.
  const nodos: Punto[] = base ? [base, ...paradas] : [...paradas];
  const n = nodos.length;
  const d = nodos.map((a) => nodos.map((b) => distanciaMetros(a, b)));
  const vuelve = base !== null && circuito;

  // Vecino más cercano (en empate gana el de menor posición en la entrada).
  const ruta = [0];
  const libres = new Set<number>(Array.from({ length: n - 1 }, (_, i) => i + 1));
  while (libres.size > 0) {
    const desde = ruta[ruta.length - 1]!;
    let mejor = -1;
    for (const i of libres) if (mejor < 0 || d[desde]![i]! < d[desde]![mejor]!) mejor = i;
    ruta.push(mejor);
    libres.delete(mejor);
  }

  // 2-opt: invertir tramos mientras acorte. El final queda libre salvo en circuito.
  let mejoro = true;
  while (mejoro) {
    mejoro = false;
    for (let i = 1; i < n - 1; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const a = ruta[i - 1]!;
        const b = ruta[i]!;
        const c = ruta[j]!;
        const siguiente = j + 1 < n ? ruta[j + 1]! : vuelve ? 0 : null;
        let delta = d[a]![c]! - d[a]![b]!;
        if (siguiente !== null) delta += d[b]![siguiente]! - d[c]![siguiente]!;
        if (delta < -MEJORA_MINIMA_M) {
          for (let x = i, y = j; x < y; x += 1, y -= 1) [ruta[x], ruta[y]] = [ruta[y]!, ruta[x]!];
          mejoro = true;
        }
      }
    }
  }

  const indices = base ? ruta.slice(1).map((i) => i - 1) : ruta;
  const ordenadas = indices.map((i) => paradas[i]!);
  const metros = longitudRecorrido(ordenadas, { base, circuito });
  if (metros >= metrosAntes - MEJORA_MINIMA_M) return igual;
  return { orden: ordenadas.map((p) => p.id), metros, metrosAntes };
}

/**
 * Aplica un orden guardado a los ids actuales: primero los conocidos en el orden guardado y
 * al final los nuevos, en su orden de entrada. Los que ya no existen se ignoran.
 */
export function aplicarOrden(actuales: readonly string[], guardado: readonly string[]): string[] {
  const pendientes = new Set(actuales);
  const salida: string[] = [];
  for (const id of guardado) {
    if (pendientes.delete(id)) salida.push(id);
  }
  for (const id of actuales) {
    if (pendientes.delete(id)) salida.push(id);
  }
  return salida;
}
