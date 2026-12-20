import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { generarVencimientos, type Frecuencia } from './calendario';
import { diaSemana } from './fechas';
import { esFestivo } from './festivos';

const base = { excluirDomingos: false, excluirFestivos: false, pais: 'CO' };

describe('generarVencimientos', () => {
  it('mensual anclado al día 31', () => {
    const v = generarVencimientos({
      ...base,
      fechaInicio: '2027-12-31',
      frecuencia: 'mensual',
      numCuotas: 4,
    });
    expect(v).toEqual(['2028-01-31', '2028-02-29', '2028-03-31', '2028-04-30']);
  });
  it('semanal y quincenal', () => {
    expect(
      generarVencimientos({
        ...base,
        fechaInicio: '2026-01-01',
        frecuencia: 'semanal',
        numCuotas: 2,
      }),
    ).toEqual(['2026-01-08', '2026-01-15']);
    expect(
      generarVencimientos({
        ...base,
        fechaInicio: '2026-01-01',
        frecuencia: 'quincenal',
        numCuotas: 2,
      }),
    ).toEqual(['2026-01-16', '2026-01-31']);
  });
  it('cada_k_dias exige cadaKDias', () => {
    expect(() =>
      generarVencimientos({
        ...base,
        fechaInicio: '2026-01-01',
        frecuencia: 'cada_k_dias',
        numCuotas: 2,
      }),
    ).toThrow(/cadaKDias/);
  });
  it('el corrimiento no se acumula en periodos siguientes', () => {
    // 2026-01-04 es domingo; semanal desde 2025-12-28 (domingo): nominal 4 ene -> lunes 5 ene.
    const v = generarVencimientos({
      ...base,
      excluirDomingos: true,
      fechaInicio: '2025-12-28',
      frecuencia: 'semanal',
      numCuotas: 3,
    });
    expect(v).toEqual(['2026-01-05', '2026-01-12', '2026-01-19']);
  });

  const arbFecha = fc
    .integer({ min: 0, max: 365 * 40 })
    .map((d) => new Date(Date.UTC(2000, 0, 1) + d * 86_400_000).toISOString().slice(0, 10));
  const arbFrec = fc.constantFrom<Frecuencia>(
    'diaria',
    'semanal',
    'quincenal',
    'mensual',
    'cada_k_dias',
  );

  it('propiedades: longitud, crecientes y sin días excluidos', () => {
    fc.assert(
      fc.property(
        arbFecha,
        arbFrec,
        fc.integer({ min: 1, max: 10 }),
        fc.integer({ min: 1, max: 60 }),
        fc.boolean(),
        fc.boolean(),
        (fechaInicio, frecuencia, k, numCuotas, excluirDomingos, excluirFestivos) => {
          const v = generarVencimientos({
            fechaInicio,
            frecuencia,
            cadaKDias: k,
            numCuotas,
            excluirDomingos,
            excluirFestivos,
            pais: 'CO',
          });
          expect(v).toHaveLength(numCuotas);
          expect(v[0]! > fechaInicio).toBe(true);
          for (let i = 1; i < v.length; i++) expect(v[i]! > v[i - 1]!).toBe(true);
          for (const f of v) {
            if (excluirDomingos) expect(diaSemana(f)).not.toBe(0);
            if (excluirFestivos) expect(esFestivo(f)).toBe(false);
          }
        },
      ),
      { numRuns: 1500 },
    );
  });
});
