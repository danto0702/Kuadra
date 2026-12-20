/**
 * Utilidades de fechas ISO 'YYYY-MM-DD'. Toda la aritmética es en UTC, por días enteros;
 * nunca depende de la zona horaria local.
 */
export type FechaISO = string;

const RE_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_DIA = 86_400_000;

export function aMs(fecha: FechaISO): number {
  const m = RE_ISO.exec(fecha);
  if (!m) throw new RangeError(`Fecha inválida (se espera YYYY-MM-DD): ${fecha}`);
  const [a, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(a, mes - 1, d);
  const chk = new Date(ms);
  if (chk.getUTCFullYear() !== a || chk.getUTCMonth() !== mes - 1 || chk.getUTCDate() !== d) {
    throw new RangeError(`Fecha inexistente: ${fecha}`);
  }
  return ms;
}

export function deMs(ms: number): FechaISO {
  const d = new Date(ms);
  const a = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dia = String(d.getUTCDate()).padStart(2, '0');
  return `${a}-${m}-${dia}`;
}

export function sumarDias(fecha: FechaISO, dias: number): FechaISO {
  return deMs(aMs(fecha) + dias * MS_DIA);
}

/** Días entre dos fechas (b - a). */
export function diferenciaDias(a: FechaISO, b: FechaISO): number {
  return Math.round((aMs(b) - aMs(a)) / MS_DIA);
}

/** 0 = domingo ... 6 = sábado. */
export function diaSemana(fecha: FechaISO): number {
  return new Date(aMs(fecha)).getUTCDay();
}

export function ultimoDiaMes(anio: number, mes: number): number {
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate();
}

/** Suma meses conservando el día ancla (se ajusta al último día del mes si no existe). */
export function sumarMeses(fecha: FechaISO, meses: number, diaAncla?: number): FechaISO {
  const d = new Date(aMs(fecha));
  const ancla = diaAncla ?? d.getUTCDate();
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + meses;
  const anio = Math.floor(total / 12);
  const mes = total - anio * 12; // 0..11
  const dia = Math.min(ancla, ultimoDiaMes(anio, mes + 1));
  return deMs(Date.UTC(anio, mes, dia));
}

export function crearFecha(anio: number, mes: number, dia: number): FechaISO {
  return deMs(Date.UTC(anio, mes - 1, dia));
}
