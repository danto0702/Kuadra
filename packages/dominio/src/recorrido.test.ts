import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { aplicarOrden, distanciaMetros, longitudRecorrido, optimizarRecorrido } from './recorrido';
import type { Parada, Punto } from './recorrido';

// Zona de una ciudad (aprox. Bogotá), datos ficticios.
const punto = fc.record({
  lat: fc.double({ min: 4.55, max: 4.75, noNaN: true }),
  lng: fc.double({ min: -74.15, max: -74.03, noNaN: true }),
});
const paradas = (max: number, min = 0) =>
  fc
    .array(punto, { minLength: min, maxLength: max })
    .map((l): Parada[] => l.map((p, i) => ({ id: `p${i}`, ...p })));
const opciones = fc.record({ base: fc.option(punto), circuito: fc.boolean() });

const enOrden = (lista: readonly Parada[], orden: readonly string[]) =>
  orden.map((id) => lista.find((p) => p.id === id)!);

function permutaciones<T>(l: T[]): T[][] {
  if (l.length <= 1) return [l];
  return l.flatMap((x, i) =>
    permutaciones([...l.slice(0, i), ...l.slice(i + 1)]).map((resto) => [x, ...resto]),
  );
}

function optimo(lista: Parada[], op: { base: Punto | null; circuito: boolean }): number {
  const candidatas = op.base
    ? permutaciones(lista)
    : permutaciones(lista.slice(1)).map((r) => [lista[0]!, ...r]);
  return Math.min(...candidatas.map((c) => longitudRecorrido(c, op)));
}

describe('distanciaMetros', () => {
  it('un grado de latitud mide cerca de 111,2 km', () => {
    expect(distanciaMetros({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(111_194.9, 0);
    expect(distanciaMetros({ lat: 4.6, lng: -74 }, { lat: 4.6, lng: -74 })).toBe(0);
  });
});

describe('longitudRecorrido', () => {
  const a = { lat: 0, lng: 0 };
  const b = { lat: 0, lng: 0.01 };
  const tramo = distanciaMetros(a, b);
  it('suma la base y la vuelta solo si hay base', () => {
    expect(longitudRecorrido([b], { base: a })).toBeCloseTo(tramo);
    expect(longitudRecorrido([b], { base: a, circuito: true })).toBeCloseTo(2 * tramo);
    expect(longitudRecorrido([a, b], { circuito: true })).toBeCloseTo(tramo);
    expect(longitudRecorrido([], { base: a, circuito: true })).toBe(0);
  });
});

describe('optimizarRecorrido', () => {
  it('devuelve una permutación, nunca empeora y es determinista', () => {
    fc.assert(
      fc.property(paradas(30), opciones, (lista, op) => {
        const r = optimizarRecorrido(lista, op);
        expect([...r.orden].sort()).toEqual(lista.map((p) => p.id).sort());
        expect(r.metrosAntes).toBeCloseTo(longitudRecorrido(lista, op), 6);
        expect(r.metros).toBeCloseTo(longitudRecorrido(enOrden(lista, r.orden), op), 6);
        expect(r.metros).toBeLessThanOrEqual(r.metrosAntes);
        expect(optimizarRecorrido(lista, op)).toEqual(r);
        if (!op.base && lista.length > 0) expect(r.orden[0]).toBe(lista[0]!.id);
      }),
      { numRuns: 200, seed: 42 },
    );
  });

  it('se acerca al óptimo de fuerza bruta en recorridos de hasta 7 paradas', async () => {
    const casos = await fc.sample(fc.tuple(paradas(7, 3), opciones), { numRuns: 150, seed: 7 });
    let suma = 0;
    for (const [lista, op] of casos) {
      const mejor = optimo(lista, op);
      const r = optimizarRecorrido(lista, op);
      expect(r.metros).toBeGreaterThanOrEqual(mejor - 1e-3);
      suma += mejor > 0 ? r.metros / mejor : 1;
    }
    expect(suma / casos.length).toBeLessThanOrEqual(1.25);
  });

  it('ordena paradas alineadas desde la base', () => {
    const base = { lat: 0, lng: 0 };
    const p = (id: string, lng: number) => ({ id, lat: 0, lng });
    const r = optimizarRecorrido([p('c', 0.03), p('a', 0.01), p('b', 0.02)], { base });
    expect(r.orden).toEqual(['a', 'b', 'c']);
    expect(r.metros).toBeLessThan(r.metrosAntes);
  });

  it('si no mejora devuelve la entrada', () => {
    const p = (id: string, lng: number) => ({ id, lat: 0, lng });
    const r = optimizarRecorrido([p('a', 0.01), p('b', 0.02), p('c', 0.03)]);
    expect(r.orden).toEqual(['a', 'b', 'c']);
    expect(r.metros).toBe(r.metrosAntes);
  });

  it('admite 0, 1 y 2 paradas y puntos coincidentes', () => {
    const base = { lat: 4.6, lng: -74 };
    const x = { id: 'x', ...base };
    const y = { id: 'y', ...base };
    expect(optimizarRecorrido([])).toEqual({ orden: [], metros: 0, metrosAntes: 0 });
    expect(optimizarRecorrido([x], { base, circuito: true }).orden).toEqual(['x']);
    expect(optimizarRecorrido([x, y]).orden).toEqual(['x', 'y']);
    expect(optimizarRecorrido([x, y, { id: 'z', ...base }], { base }).metros).toBe(0);
  });

  it('rechaza ids repetidos y coordenadas no finitas', () => {
    const a = { id: 'a', lat: 1, lng: 1 };
    expect(() => optimizarRecorrido([a, a])).toThrow(RangeError);
    expect(() => optimizarRecorrido([{ ...a, lat: Number.NaN }])).toThrow(RangeError);
    expect(() => optimizarRecorrido([{ ...a, lng: Infinity }])).toThrow(RangeError);
    expect(() => optimizarRecorrido([a], { base: { lat: Number.NaN, lng: 0 } })).toThrow(
      RangeError,
    );
  });

  it('ordena 200 paradas en menos de 500 ms', async () => {
    const [lista] = await fc.sample(paradas(200, 200), { numRuns: 1, seed: 3 });
    const inicio = performance.now();
    const r = optimizarRecorrido(lista!, { base: { lat: 4.6, lng: -74.08 }, circuito: true });
    expect(performance.now() - inicio).toBeLessThan(500);
    expect(r.orden).toHaveLength(200);
  });
});

describe('aplicarOrden', () => {
  it('ordena los conocidos, ignora los que no existen y deja los nuevos al final', () => {
    expect(aplicarOrden(['a', 'b', 'c', 'd'], ['c', 'x', 'a'])).toEqual(['c', 'a', 'b', 'd']);
    expect(aplicarOrden(['a', 'b'], [])).toEqual(['a', 'b']);
    expect(aplicarOrden([], ['a'])).toEqual([]);
    expect(aplicarOrden(['a', 'b'], ['b', 'b', 'a'])).toEqual(['b', 'a']);
  });
});
