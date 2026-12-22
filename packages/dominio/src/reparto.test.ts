import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cruzarPartes, repartirCobro, type CreditoAbierto } from './reparto';

const cuota = (id: string, numero: number, vencimiento: string, valor: number, pagado = 0) => ({
  id,
  numero,
  vencimiento,
  valor,
  pagado,
});
const dos: CreditoAbierto[] = [
  {
    creditoId: 'a',
    cuotas: [cuota('a1', 1, '2026-01-01', 1000, 400), cuota('a2', 2, '2026-01-08', 1000)],
  },
  { creditoId: 'b', cuotas: [cuota('b1', 1, '2026-01-05', 500)] },
];

describe('repartirCobro', () => {
  it('paga primero la cuota más antigua y sigue con la que sigue, de cualquier crédito', () => {
    expect(repartirCobro(dos, 600).reparto).toEqual([{ creditoId: 'a', monto: 600 }]);
    expect(repartirCobro(dos, 1100).reparto).toEqual([
      { creditoId: 'a', monto: 600 },
      { creditoId: 'b', monto: 500 },
    ]);
    expect(repartirCobro(dos, 1400).reparto).toEqual([
      { creditoId: 'a', monto: 900 },
      { creditoId: 'b', monto: 500 },
    ]);
    expect(repartirCobro(dos, 9000).sobrante).toBe(9000 - 2100);
  });
  it('rechaza montos inválidos', () => {
    expect(() => repartirCobro(dos, 1.5)).toThrow(RangeError);
    expect(() => repartirCobro(dos, -1)).toThrow(RangeError);
  });
  it('propiedad: suma exacta, nada negativo y nunca supera el saldo de un crédito', () => {
    const arb = fc.array(
      fc.array(
        fc.record({
          dia: fc.integer({ min: 1, max: 28 }),
          valor: fc.integer({ min: 1, max: 100_000 }),
          frac: fc.double({ min: 0, max: 1, noNaN: true }),
        }),
        { maxLength: 8 },
      ),
      { maxLength: 4 },
    );
    fc.assert(
      fc.property(arb, fc.integer({ min: 0, max: 4_000_000 }), (datos, monto) => {
        const creditos = datos.map((l, i) => ({
          creditoId: `c${i}`,
          cuotas: l.map((q, n) =>
            cuota(
              `c${i}-${n}`,
              n + 1,
              `2026-01-${String(q.dia).padStart(2, '0')}`,
              q.valor,
              Math.floor(q.valor * q.frac),
            ),
          ),
        }));
        const saldo = new Map(
          creditos.map((c) => [c.creditoId, c.cuotas.reduce((s, q) => s + q.valor - q.pagado, 0)]),
        );
        const deuda = [...saldo.values()].reduce((s, x) => s + x, 0);
        const r = repartirCobro(creditos, monto);
        expect(r.reparto.reduce((s, x) => s + x.monto, 0)).toBe(Math.min(monto, deuda));
        expect(r.sobrante).toBe(Math.max(0, monto - deuda));
        for (const x of r.reparto) {
          expect(Number.isInteger(x.monto) && x.monto > 0).toBe(true);
          expect(x.monto).toBeLessThanOrEqual(saldo.get(x.creditoId)!);
        }
      }),
    );
  });
});

describe('cruzarPartes', () => {
  it('propiedad: cada crédito y cada método conservan su total', () => {
    const montos = fc.array(fc.integer({ min: 1, max: 100_000 }), { minLength: 1, maxLength: 4 });
    fc.assert(
      fc.property(montos, fc.double({ min: 0, max: 1, noNaN: true }), (porCredito, frac) => {
        const total = porCredito.reduce((s, x) => s + x, 0);
        const efectivo = Math.floor(total * frac);
        const reparto = porCredito.map((monto, i) => ({ creditoId: `c${i}`, monto }));
        const partes = [
          { metodo: 'efectivo', monto: efectivo },
          { metodo: 'digital', monto: total - efectivo },
        ].filter((p) => p.monto > 0);
        const salida = cruzarPartes(reparto, partes);
        for (const r of reparto) {
          expect(
            salida.filter((s) => s.creditoId === r.creditoId).reduce((a, s) => a + s.monto, 0),
          ).toBe(r.monto);
        }
        for (const p of partes) {
          expect(salida.filter((s) => s.metodo === p.metodo).reduce((a, s) => a + s.monto, 0)).toBe(
            p.monto,
          );
        }
        expect(salida.every((s) => s.monto > 0)).toBe(true);
      }),
    );
  });
});
