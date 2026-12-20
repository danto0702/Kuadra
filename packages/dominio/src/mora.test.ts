import { describe, expect, it } from 'vitest';
import { diasMora, rangoAging } from './mora';
import { calcularRenovacion } from './renovacion';

describe('diasMora', () => {
  const cs = [
    { vencimiento: '2026-01-10', valor: 100, pagado: 100 },
    { vencimiento: '2026-01-12', valor: 100, pagado: 50 },
    { vencimiento: '2026-01-15', valor: 100, pagado: 0 },
  ];
  it('usa la cuota impaga más antigua', () => {
    expect(diasMora(cs, '2026-01-20', 0)).toBe(8);
  });
  it('resta gracia, mínimo 0', () => {
    expect(diasMora(cs, '2026-01-20', 3)).toBe(5);
    expect(diasMora(cs, '2026-01-20', 30)).toBe(0);
  });
  it('sin deuda o futura es 0', () => {
    expect(diasMora([], '2026-01-20')).toBe(0);
    expect(diasMora(cs, '2026-01-01')).toBe(0);
  });
});

describe('rangoAging', () => {
  it('límites', () => {
    expect([0, 1, 7, 8, 15, 16, 30, 31].map(rangoAging)).toEqual([
      'al_dia',
      '1_7',
      '1_7',
      '8_15',
      '8_15',
      '16_30',
      '16_30',
      'mas_30',
    ]);
  });
});

describe('calcularRenovacion', () => {
  it('descuenta saldo y entrega el resto', () => {
    expect(calcularRenovacion({ saldoPendienteAnterior: 30_000, nuevoCapital: 100_000 })).toEqual({
      saldoDescontado: 30_000,
      efectivoAEntregar: 70_000,
      saldoRestante: 0,
    });
  });
  it('error si el nuevo capital no cubre el saldo', () => {
    expect(() =>
      calcularRenovacion({ saldoPendienteAnterior: 50_000, nuevoCapital: 40_000 }),
    ).toThrow(/no cubre/);
  });
  it('permitirMenor deja saldo restante', () => {
    expect(
      calcularRenovacion({
        saldoPendienteAnterior: 50_000,
        nuevoCapital: 40_000,
        permitirMenor: true,
      }),
    ).toEqual({ saldoDescontado: 40_000, efectivoAEntregar: 0, saldoRestante: 10_000 });
  });
});
