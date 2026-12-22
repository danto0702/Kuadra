/**
 * Lógica pura de reportes (docs/REPORTES.md): porcentajes en puntos básicos, rangos de periodo en
 * la zona de la organización, agrupación de la serie diaria y escritura de CSV.
 */
import { aMs, crearFecha, diaSemana, diferenciaDias, sumarDias, type FechaISO } from './fechas';

/** 8750 -> "87,5 %". `null` (denominador cero) es "Sin datos", nunca 0 %. */
export function porcentajeBp(bp: number | null | undefined): string {
  if (bp === null || bp === undefined) return 'Sin datos';
  const decimas = Math.round(bp / 10);
  const signo = decimas < 0 ? '-' : '';
  const abs = Math.abs(decimas);
  const entero = Math.floor(abs / 10);
  const resto = abs % 10;
  return `${signo}${entero}${resto ? `,${resto}` : ''} %`;
}

/** Parte sobre todo en puntos básicos enteros (hacia abajo); null si el todo es cero. */
export function razonBp(parte: number, todo: number): number | null {
  return todo === 0 ? null : Math.floor((parte * 10_000) / todo);
}

/** Fecha 'YYYY-MM-DD' de un instante en la zona horaria dada (la de la organización). */
export function fechaEnZona(ms: number, zona = 'America/Bogota'): FechaISO {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: zona,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

export type Periodo = 'hoy' | '7_dias' | 'este_mes' | 'mes_pasado' | 'personalizado';
export const MAX_DIAS_REPORTE = 366;

export interface Rango {
  desde: FechaISO;
  hasta: FechaISO;
}

/** Devuelve null si el rango personalizado está incompleto, invertido o pasa de 366 días. */
export function rangoPeriodo(
  periodo: Periodo,
  ahoraMs: number,
  zona: string,
  personalizado?: Partial<Rango>,
): Rango | null {
  const hoy = fechaEnZona(ahoraMs, zona);
  const [anio, mes] = [Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7))];
  switch (periodo) {
    case 'hoy':
      return { desde: hoy, hasta: hoy };
    case '7_dias':
      return { desde: sumarDias(hoy, -6), hasta: hoy };
    case 'este_mes':
      return { desde: crearFecha(anio, mes, 1), hasta: hoy };
    case 'mes_pasado': {
      const hasta = sumarDias(crearFecha(anio, mes, 1), -1);
      return { desde: `${hasta.slice(0, 8)}01`, hasta };
    }
    case 'personalizado': {
      const { desde, hasta } = personalizado ?? {};
      if (!desde || !hasta) return null;
      try {
        aMs(desde);
        aMs(hasta);
      } catch {
        return null;
      }
      const dias = diferenciaDias(desde, hasta) + 1;
      return dias >= 1 && dias <= MAX_DIAS_REPORTE ? { desde, hasta } : null;
    }
  }
}

export interface DiaSerie {
  fecha: FechaISO;
  recaudado: number;
  esperado: number;
}

export type Granularidad = 'dia' | 'semana' | 'mes';

export interface PuntoSerie extends Rango {
  recaudado: number;
  esperado: number;
}

/** Por semana (de lunes a domingo) si hay más de 31 días; por mes si hay más de 180. */
export function agruparSerie(serie: readonly DiaSerie[]): {
  granularidad: Granularidad;
  puntos: PuntoSerie[];
} {
  const granularidad: Granularidad =
    serie.length > 180 ? 'mes' : serie.length > 31 ? 'semana' : 'dia';
  const clave = (f: FechaISO) =>
    granularidad === 'mes'
      ? f.slice(0, 7)
      : granularidad === 'semana'
        ? sumarDias(f, -((diaSemana(f) + 6) % 7))
        : f;
  const grupos = new Map<string, PuntoSerie>();
  for (const d of serie) {
    const k = clave(d.fecha);
    const g = grupos.get(k);
    if (g) {
      g.hasta = d.fecha;
      g.recaudado += d.recaudado;
      g.esperado += d.esperado;
    } else {
      grupos.set(k, {
        desde: d.fecha,
        hasta: d.fecha,
        recaudado: d.recaudado,
        esperado: d.esperado,
      });
    }
  }
  return { granularidad, puntos: [...grupos.values()] };
}

/**
 * Una celda de CSV separado por punto y coma. Los números no se tocan (un monto negativo sigue
 * siendo número); el texto que podría ejecutarse como fórmula se antepone con '.
 */
export function celdaCsv(valor: unknown): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'number') {
    // Coordenadas: con ";" como separador, el decimal en español es la coma.
    return Number.isInteger(valor) ? String(valor) : String(valor).replace('.', ',');
  }
  let texto = String(valor);
  if (/^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  return /[;"\r\n]/.test(texto) ? `"${texto.replaceAll('"', '""')}"` : texto;
}

export const BOM = '\uFEFF';

/** CSV con BOM, punto y coma y CRLF (lo que abre bien Excel en español). */
export function generarCsv(
  encabezados: readonly string[],
  filas: ReadonlyArray<readonly unknown[]>,
): string {
  return BOM + [encabezados, ...filas].map((f) => f.map(celdaCsv).join(';')).join('\r\n') + '\r\n';
}
