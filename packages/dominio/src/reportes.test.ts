import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { diferenciaDias, sumarDias } from './fechas';
import {
  agruparSerie,
  celdaCsv,
  generarCsv,
  porcentajeBp,
  rangoPeriodo,
  razonBp,
} from './reportes';

describe('puntos básicos', () => {
  it('se muestran con coma decimal y sin datos cuando no hay denominador', () => {
    expect(porcentajeBp(8750)).toBe('87,5 %');
    expect(porcentajeBp(10_000)).toBe('100 %');
    expect(porcentajeBp(12_345)).toBe('123,5 %');
    expect(porcentajeBp(0)).toBe('0 %');
    expect(porcentajeBp(null)).toBe('Sin datos');
    expect(razonBp(5, 0)).toBeNull();
    expect(razonBp(7, 8)).toBe(8750);
  });
});

describe('rangos de periodo en la zona de la organización', () => {
  // 1 de enero 2027, 03:00 UTC = 31 de diciembre 2026, 10 p. m. en Bogotá.
  const ahora = Date.parse('2027-01-01T03:00:00Z');

  it('"hoy" depende de la zona de la organización, no de UTC', () => {
    expect(rangoPeriodo('hoy', ahora, 'America/Bogota')).toEqual({
      desde: '2026-12-31',
      hasta: '2026-12-31',
    });
    expect(rangoPeriodo('hoy', ahora, 'Europe/Madrid')).toEqual({
      desde: '2027-01-01',
      hasta: '2027-01-01',
    });
  });

  it('7 días, este mes y mes pasado', () => {
    expect(rangoPeriodo('7_dias', ahora, 'America/Bogota')).toEqual({
      desde: '2026-12-25',
      hasta: '2026-12-31',
    });
    expect(rangoPeriodo('este_mes', ahora, 'America/Bogota')).toEqual({
      desde: '2026-12-01',
      hasta: '2026-12-31',
    });
    expect(rangoPeriodo('mes_pasado', ahora, 'Europe/Madrid')).toEqual({
      desde: '2026-12-01',
      hasta: '2026-12-31',
    });
    expect(rangoPeriodo('mes_pasado', Date.parse('2028-03-15T12:00:00Z'), 'UTC')).toEqual({
      desde: '2028-02-01',
      hasta: '2028-02-29',
    });
  });

  it('el personalizado exige dos fechas, en orden y de máximo 366 días', () => {
    const r = (desde: string, hasta: string) =>
      rangoPeriodo('personalizado', ahora, 'UTC', { desde, hasta });
    expect(r('2026-01-01', '2027-01-01')).not.toBeNull();
    expect(r('2026-01-01', '2027-01-02')).toBeNull();
    expect(r('2026-01-02', '2026-01-01')).toBeNull();
    expect(r('2026-02-30', '2026-03-01')).toBeNull();
    expect(r('', '2026-03-01')).toBeNull();
  });
});

describe('agrupación de la serie', () => {
  const dia = fc.record({
    recaudado: fc.nat(5_000_000),
    esperado: fc.nat(5_000_000),
  });

  it('no pierde ni un peso y cubre el rango sin huecos', () => {
    fc.assert(
      fc.property(fc.array(dia, { minLength: 1, maxLength: 366 }), fc.nat(1000), (dias, i) => {
        const inicio = sumarDias('2025-01-01', i);
        const serie = dias.map((d, k) => ({ fecha: sumarDias(inicio, k), ...d }));
        const { granularidad, puntos } = agruparSerie(serie);
        expect(granularidad).toBe(
          serie.length > 180 ? 'mes' : serie.length > 31 ? 'semana' : 'dia',
        );
        for (const campo of ['recaudado', 'esperado'] as const) {
          expect(puntos.reduce((s, p) => s + p[campo], 0)).toBe(
            serie.reduce((s, d) => s + d[campo], 0),
          );
        }
        expect(puntos[0]!.desde).toBe(inicio);
        expect(puntos.at(-1)!.hasta).toBe(serie.at(-1)!.fecha);
        for (let k = 1; k < puntos.length; k += 1) {
          expect(diferenciaDias(puntos[k - 1]!.hasta, puntos[k]!.desde)).toBe(1);
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe('CSV', () => {
  it('protege las fórmulas solo en texto y no toca montos negativos', () => {
    for (const t of ['=1+1', '+57300', '-2', '@x', '\tx']) {
      expect(celdaCsv(t)).toBe(`'${t}`);
    }
    expect(celdaCsv('\rx')).toBe('"\'\rx"');
    expect(celdaCsv(-5000)).toBe('-5000');
    expect(celdaCsv('=HYPERLINK("a";"b")')).toBe('"\'=HYPERLINK(""a"";""b"")"');
    expect(celdaCsv('a;b')).toBe('"a;b"');
    expect(celdaCsv(null)).toBe('');
    expect(celdaCsv(4.62)).toBe('4,62');
  });

  it('usa BOM, punto y coma y CRLF', () => {
    expect(generarCsv(['A', 'B'], [['ñandú', 2]])).toBe('\uFEFFA;B\r\nñandú;2\r\n');
  });
});
