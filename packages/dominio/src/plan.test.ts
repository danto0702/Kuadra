import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Frecuencia } from './calendario';
import { generarPlan, type EntradaPlan, type Modalidad } from './plan';
import { esFestivo } from './festivos';
import { diaSemana } from './fechas';

describe('ejemplos legibles', () => {
  it('100.000 al 20 %, 24 cuotas diarias sin domingos ni festivos desde 2026-12-21', () => {
    const p = generarPlan({
      capital: 100_000,
      modalidad: 'tasa_fija_capital',
      tasaBp: 2000,
      numCuotas: 24,
      fechaInicio: '2026-12-21',
      frecuencia: 'diaria',
      excluirDomingos: true,
      excluirFestivos: true,
      pais: 'CO',
    });
    expect(p.total).toBe(120_000);
    expect(p.interesTotal).toBe(20_000);
    expect(p.cuotas).toHaveLength(24);
    expect(p.cuotas.every((c) => c.valor === 5000)).toBe(true);
    const venc = p.cuotas.map((c) => c.vencimiento);
    expect(venc[0]).toBe('2026-12-22');
    expect(venc).not.toContain('2026-12-25');
    expect(venc).not.toContain('2026-12-27');
    expect(venc).toContain('2026-12-26');
  });

  const comun = {
    fechaInicio: '2026-01-01',
    frecuencia: 'mensual' as const,
    excluirDomingos: false,
    excluirFestivos: false,
    pais: 'CO',
  };
  it('saldo_insoluto', () => {
    const p = generarPlan({
      ...comun,
      capital: 1_000_000,
      modalidad: 'saldo_insoluto',
      tasaBp: 300,
      numCuotas: 4,
    });
    expect(p.cuotas.map((c) => c.valor)).toEqual([280_000, 272_500, 265_000, 257_500]);
    expect(p.interesTotal).toBe(75_000);
  });
  it('cuota_fija', () => {
    const p = generarPlan({
      ...comun,
      capital: 1_000_000,
      modalidad: 'cuota_fija',
      tasaBp: 300,
      numCuotas: 4,
    });
    expect(p.cuotas.slice(0, 3).map((c) => c.valor)).toEqual([269_027, 269_027, 269_027]);
    expect(p.total).toBe(p.cuotas.reduce((a, c) => a + c.valor, 0));
  });
  it('abono_libre', () => {
    const p = generarPlan({
      ...comun,
      capital: 200_000,
      modalidad: 'abono_libre',
      tasaBp: 1000,
      numCuotas: 3,
    });
    expect(p.cuotas).toEqual([{ numero: 1, vencimiento: '2026-04-01', valor: 220_000 }]);
  });
  it('redondearA: cuotas a múltiplos y la última absorbe', () => {
    const p = generarPlan({
      ...comun,
      capital: 100_000,
      modalidad: 'tasa_fija_capital',
      tasaBp: 0,
      numCuotas: 3,
      redondearA: 1000,
    });
    expect(p.cuotas.map((c) => c.valor)).toEqual([34_000, 34_000, 32_000]);
  });
  it('redondearA que deja la última <= 0 lanza error descriptivo', () => {
    expect(() =>
      generarPlan({
        ...comun,
        capital: 1000,
        modalidad: 'tasa_fija_capital',
        tasaBp: 0,
        numCuotas: 3,
        redondearA: 1000,
      }),
    ).toThrow(/última cuota/);
  });
});

describe('cuota_fija con tasas altas y muchas cuotas (regresiones)', () => {
  const base = {
    modalidad: 'cuota_fija' as const,
    fechaInicio: '2024-01-01',
    frecuencia: 'diaria' as const,
    excluirDomingos: false,
    excluirFestivos: false,
    pais: 'CO',
  };
  const revisar = (e: EntradaPlan) => {
    const p = generarPlan(e);
    const v = p.cuotas.map((c) => c.valor);
    expect(v).toHaveLength(e.numCuotas);
    expect(v.every((x) => Number.isSafeInteger(x) && x > 0)).toBe(true);
    expect(v.reduce((a, b) => a + b, 0)).toBe(p.total);
    expect(p.total).toBe(Number(e.capital) + p.interesTotal);
    return { p, v };
  };

  it('el total cabe aunque la cuota redondeada agote el saldo (antes: 11155274978072968)', () => {
    const { p, v } = revisar({ ...base, capital: 48_437_519, tasaBp: 11_957, numCuotas: 26 });
    expect(v.slice(0, -1).every((x) => x === 57_916_741)).toBe(true);
    expect(v[25]).toBe(106_354_260);
    expect(p.total).toBe(1_554_272_785);
  });

  it('115.391 al 25,57 % en 60 cuotas, sin redondeo y redondeando a 100', () => {
    const e = { ...base, capital: 115_391, tasaBp: 2557, numCuotas: 60 };
    const exacto = revisar(e);
    expect(exacto.v.slice(0, -1).every((x) => x === 29_505)).toBe(true);
    expect(exacto.v[59]).toBe(144_896);
    const redondeado = revisar({ ...e, redondearA: 100 });
    expect(redondeado.v.slice(0, -1).every((x) => x === 29_600)).toBe(true);
    expect(redondeado.v[59]).toBe(139_291);
    expect(redondeado.p.total).toBe(exacto.p.total);
  });

  it.each([
    [1014, 458, 142],
    [4_996_202, 9767, 29],
    [49_993_886, 5009, 49],
  ])('contraejemplo de fast-check: capital %i, %i bp, %i cuotas', (capital, tasaBp, numCuotas) => {
    revisar({ ...base, capital, tasaBp, numCuotas });
  });

  it.each(['tasa_fija_capital', 'saldo_insoluto', 'cuota_fija', 'abono_libre'] as const)(
    '%s: un total que no cabe en un entero seguro se rechaza con mensaje claro',
    (modalidad) => {
      expect(() =>
        generarPlan({
          ...base,
          modalidad,
          capital: Number.MAX_SAFE_INTEGER,
          tasaBp: 100,
          numCuotas: 2,
        }),
      ).toThrow(/supera el máximo de pesos/);
    },
  );

  it('capital·tasa por encima de 2^53 se calcula sin perder un peso', () => {
    const p = generarPlan({
      ...base,
      modalidad: 'tasa_fija_capital',
      capital: 900_000_000_000_001,
      tasaBp: 5001,
      numCuotas: 1,
    });
    // 900000000000001 · 5001 / 10000 = 450090000000000,5001
    expect(p.interesTotal).toBe(450_090_000_000_001);
    expect(p.total).toBe(1_350_090_000_000_002);
  });
});

const modalidades: Modalidad[] = [
  'tasa_fija_capital',
  'saldo_insoluto',
  'cuota_fija',
  'abono_libre',
];
const frecuencias: Frecuencia[] = ['diaria', 'semanal', 'quincenal', 'mensual', 'cada_k_dias'];

type ValorDe<T> = T extends fc.Arbitrary<infer V> ? V : never;

const arbEntrada = fc.record({
  capital: fc.integer({ min: 1000, max: 50_000_000 }),
  modalidad: fc.constantFrom(...modalidades),
  tasaBp: fc.integer({ min: 0, max: 20_000 }),
  numCuotas: fc.integer({ min: 1, max: 365 }),
  frecuencia: fc.constantFrom(...frecuencias),
  cadaKDias: fc.integer({ min: 1, max: 20 }),
  excluirDomingos: fc.boolean(),
  excluirFestivos: fc.boolean(),
  dia: fc.integer({ min: 0, max: 3000 }),
});

const aEntrada = (x: ValorDe<typeof arbEntrada>): EntradaPlan => ({
  capital: x.capital,
  modalidad: x.modalidad,
  tasaBp: x.tasaBp,
  numCuotas: x.numCuotas,
  frecuencia: x.frecuencia,
  cadaKDias: x.cadaKDias,
  excluirDomingos: x.excluirDomingos,
  excluirFestivos: x.excluirFestivos,
  pais: 'CO',
  fechaInicio: new Date(Date.UTC(2024, 0, 1) + x.dia * 86_400_000).toISOString().slice(0, 10),
});

describe('generarPlan propiedades', () => {
  it('invariantes para todas las modalidades y frecuencias', () => {
    fc.assert(
      fc.property(arbEntrada, (x) => {
        const e = aEntrada(x);
        const p = generarPlan(e);
        const suma = p.cuotas.reduce((a, c) => a + c.valor, 0);
        expect(suma).toBe(p.total);
        expect(p.total).toBe(e.capital + p.interesTotal);
        expect(p.interesTotal).toBeGreaterThanOrEqual(0);
        expect(p.cuotas).toHaveLength(e.modalidad === 'abono_libre' ? 1 : e.numCuotas);
        for (const c of p.cuotas) {
          expect(c.valor).toBeGreaterThan(0);
          expect(Number.isSafeInteger(c.valor)).toBe(true);
          if (e.excluirDomingos) expect(diaSemana(c.vencimiento)).not.toBe(0);
          if (e.excluirFestivos) expect(esFestivo(c.vencimiento)).toBe(false);
        }
        for (let i = 1; i < p.cuotas.length; i++) {
          expect(p.cuotas[i]!.vencimiento > p.cuotas[i - 1]!.vencimiento).toBe(true);
        }
      }),
      { numRuns: 2000 },
    );
  }, 120_000);

  it('cuota_fija con tasa 0 produce cuotas iguales (salvo residuo en la última)', () => {
    fc.assert(
      fc.property(arbEntrada, (x) => {
        const p = generarPlan({ ...aEntrada(x), modalidad: 'cuota_fija', tasaBp: 0 });
        expect(p.interesTotal).toBe(0);
        const v = p.cuotas.map((c) => c.valor);
        for (let i = 1; i < v.length - 1; i++) expect(v[i]).toBe(v[0]);
        expect(Math.abs(v[v.length - 1]! - v[0]!)).toBeLessThanOrEqual(v.length);
      }),
      { numRuns: 1500 },
    );
  });

  it('saldo_insoluto: cuotas no crecientes salvo la última', () => {
    fc.assert(
      fc.property(arbEntrada, (x) => {
        const p = generarPlan({ ...aEntrada(x), modalidad: 'saldo_insoluto' });
        const v = p.cuotas.map((c) => c.valor);
        for (let i = 1; i < v.length - 1; i++) expect(v[i]!).toBeLessThanOrEqual(v[i - 1]!);
      }),
      { numRuns: 1500 },
    );
  });

  it('redondearA: múltiplos salvo la última; o error descriptivo', () => {
    fc.assert(
      fc.property(arbEntrada, fc.constantFrom(100, 1000), (x, r) => {
        const e = { ...aEntrada(x), redondearA: r };
        let p;
        try {
          p = generarPlan(e);
        } catch (err) {
          expect((err as Error).message).toMatch(/última cuota/);
          return;
        }
        expect(p.cuotas.reduce((a, c) => a + c.valor, 0)).toBe(p.total);
        expect(p.total).toBe(e.capital + p.interesTotal);
        for (const c of p.cuotas.slice(0, -1)) expect(c.valor % r).toBe(0);
        for (const c of p.cuotas) expect(c.valor).toBeGreaterThan(0);
      }),
      { numRuns: 1500 },
    );
  });
});
