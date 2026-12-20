import { describe, expect, it } from 'vitest';
import { formatearPesos, pesos, restar, sumar } from './dinero';

describe('pesos', () => {
  it('acepta enteros', () => {
    expect(pesos(1250000)).toBe(1250000);
    expect(pesos(0)).toBe(0);
    expect(pesos(-500)).toBe(-500);
  });
  it('rechaza no enteros, NaN e infinitos', () => {
    expect(() => pesos(10.5)).toThrow(RangeError);
    expect(() => pesos(Number.NaN)).toThrow(RangeError);
    expect(() => pesos(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
  it('rechaza enteros no seguros', () => {
    expect(() => pesos(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
  });
});

describe('formatearPesos', () => {
  it('formatea con puntos y espacio normal', () => {
    expect(formatearPesos(pesos(1250000))).toBe('$ 1.250.000');
    expect(formatearPesos(pesos(0))).toBe('$ 0');
    expect(formatearPesos(pesos(999))).toBe('$ 999');
    expect(formatearPesos(pesos(1000))).toBe('$ 1.000');
    expect(formatearPesos(pesos(25000))).toBe('$ 25.000');
  });
  it('usa espacio normal, no unificador', () => {
    expect(formatearPesos(pesos(5000))).not.toContain('\u00a0');
  });
  it('formatea negativos', () => {
    expect(formatearPesos(pesos(-15000))).toBe('-$ 15.000');
  });
});

describe('aritmética', () => {
  it('suma y resta enteros', () => {
    expect(sumar(pesos(100), pesos(250))).toBe(350);
    expect(restar(pesos(100), pesos(250))).toBe(-150);
  });
});
