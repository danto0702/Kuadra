import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { aplicarAsignaciones, asignarAbono, estadoCuota, type CuotaFifo } from './fifo';

const cuotas = (): CuotaFifo[] => [
  { id: 'c2', numero: 2, vencimiento: '2026-02-01', valor: 1000, pagado: 0 },
  { id: 'c1', numero: 1, vencimiento: '2026-01-01', valor: 1000, pagado: 400 },
  { id: 'c3', numero: 3, vencimiento: '2026-03-01', valor: 1000, pagado: 0 },
];

describe('asignarAbono', () => {
  it('cubre saldo de la más antigua y deja parcial', () => {
    expect(asignarAbono(cuotas(), 300)).toEqual({
      asignaciones: [{ cuotaId: 'c1', monto: 300 }],
      sobrante: 0,
    });
  });
  it('distribuye el excedente en orden cronológico', () => {
    expect(asignarAbono(cuotas(), 1800)).toEqual({
      asignaciones: [
        { cuotaId: 'c1', monto: 600 },
        { cuotaId: 'c2', monto: 1000 },
        { cuotaId: 'c3', monto: 200 },
      ],
      sobrante: 0,
    });
  });
  it('sobrante cuando excede la deuda', () => {
    expect(asignarAbono(cuotas(), 5000).sobrante).toBe(5000 - 2600);
  });
  it('rechaza montos inválidos', () => {
    expect(() => asignarAbono(cuotas(), -1)).toThrow(RangeError);
    expect(() => asignarAbono(cuotas(), 1.5)).toThrow(RangeError);
  });
  it('estadoCuota', () => {
    expect(estadoCuota(100, 0)).toBe('pendiente');
    expect(estadoCuota(100, 1)).toBe('parcial');
    expect(estadoCuota(100, 100)).toBe('pagada');
  });
});

const arbCuotas = fc
  .array(
    fc.record({
      dia: fc.integer({ min: 0, max: 40 }),
      valor: fc.integer({ min: 1, max: 100_000 }),
      frac: fc.double({ min: 0, max: 1, noNaN: true }),
    }),
    { minLength: 0, maxLength: 15 },
  )
  .map((xs) =>
    xs.map((x, i) => ({
      id: `id${i}`,
      numero: i + 1,
      vencimiento: new Date(Date.UTC(2026, 0, 1 + x.dia)).toISOString().slice(0, 10),
      valor: x.valor,
      pagado: Math.floor(x.valor * x.frac),
    })),
  );

describe('FIFO propiedades', () => {
  it('conserva el monto y no excede saldos', () => {
    fc.assert(
      fc.property(arbCuotas, fc.integer({ min: 0, max: 2_000_000 }), (cs, monto) => {
        const r = asignarAbono(cs, monto);
        const suma = r.asignaciones.reduce((a, x) => a + x.monto, 0);
        expect(suma + r.sobrante).toBe(monto);
        for (const a of r.asignaciones) {
          const c = cs.find((x) => x.id === a.cuotaId)!;
          expect(a.monto).toBeGreaterThan(0);
          expect(a.monto).toBeLessThanOrEqual(c.valor - c.pagado);
        }
        if (r.sobrante > 0) {
          const despues = aplicarAsignaciones(cs, r.asignaciones);
          for (const c of despues) expect(c.pagado).toBeGreaterThanOrEqual(c.valor);
        }
      }),
      { numRuns: 2000 },
    );
  });
  it('si se toca una cuota posterior, las anteriores quedan pagadas', () => {
    fc.assert(
      fc.property(arbCuotas, fc.integer({ min: 0, max: 2_000_000 }), (cs, monto) => {
        const r = asignarAbono(cs, monto);
        const despues = aplicarAsignaciones(cs, r.asignaciones);
        const orden = [...despues].sort(
          (a, b) =>
            a.vencimiento.localeCompare(b.vencimiento) ||
            a.numero - b.numero ||
            a.id.localeCompare(b.id),
        );
        const tocadas = new Set(r.asignaciones.map((a) => a.cuotaId));
        let ultimaTocada = -1;
        orden.forEach((c, i) => {
          if (tocadas.has(c.id)) ultimaTocada = i;
        });
        for (let i = 0; i < ultimaTocada; i++) {
          expect(orden[i]!.pagado).toBeGreaterThanOrEqual(orden[i]!.valor);
        }
      }),
      { numRuns: 2000 },
    );
  });
  it('composición: a luego b equivale a a+b', () => {
    fc.assert(
      fc.property(
        arbCuotas,
        fc.integer({ min: 0, max: 800_000 }),
        fc.integer({ min: 0, max: 800_000 }),
        (cs, a, b) => {
          const r1 = asignarAbono(cs, a);
          const mid = aplicarAsignaciones(cs, r1.asignaciones);
          const r2 = asignarAbono(mid, b);
          const final2 = aplicarAsignaciones(mid, r2.asignaciones);
          const r = asignarAbono(cs, a + b);
          const final1 = aplicarAsignaciones(cs, r.asignaciones);
          expect(final2).toEqual(final1);
          expect(r1.sobrante === 0 ? r2.sobrante : r1.sobrante + b).toBe(r.sobrante);
        },
      ),
      { numRuns: 2000 },
    );
  });
});
