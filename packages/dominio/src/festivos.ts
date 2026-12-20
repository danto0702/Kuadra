import { crearFecha, diaSemana, sumarDias, type FechaISO } from './fechas';

export interface Festivo {
  fecha: FechaISO;
  nombre: string;
}

export type CalendarioFestivos = (anio: number) => Festivo[];

export const ANIO_MIN = 1984;
export const ANIO_MAX = 2199;

/** Domingo de Pascua (algoritmo anónimo gregoriano, Meeus/Jones/Butcher). */
export function pascua(anio: number): FechaISO {
  const a = anio % 19;
  const b = Math.floor(anio / 100);
  const c = anio % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return crearFecha(anio, mes, dia);
}

/** Traslada al lunes siguiente (Ley 51 de 1983); si ya es lunes se queda. */
function aLunes(fecha: FechaISO): FechaISO {
  const dow = diaSemana(fecha);
  return sumarDias(fecha, (8 - dow) % 7);
}

export function festivosColombia(anio: number): Festivo[] {
  if (!Number.isInteger(anio) || anio < ANIO_MIN || anio > ANIO_MAX) {
    throw new RangeError(`Año fuera de rango (${ANIO_MIN}-${ANIO_MAX}): ${String(anio)}`);
  }
  const lista: Festivo[] = [];
  const fijo = (mes: number, dia: number, nombre: string) =>
    lista.push({ fecha: crearFecha(anio, mes, dia), nombre });
  const emiliani = (mes: number, dia: number, nombre: string) =>
    lista.push({ fecha: aLunes(crearFecha(anio, mes, dia)), nombre });
  const desdePascua = (dias: number, nombre: string, lunes: boolean) => {
    const f = sumarDias(pascua(anio), dias);
    lista.push({ fecha: lunes ? aLunes(f) : f, nombre });
  };

  fijo(1, 1, 'Año Nuevo');
  emiliani(1, 6, 'Reyes Magos');
  emiliani(3, 19, 'San José');
  desdePascua(-3, 'Jueves Santo', false);
  desdePascua(-2, 'Viernes Santo', false);
  fijo(5, 1, 'Día del Trabajo');
  desdePascua(39, 'Ascensión del Señor', true);
  desdePascua(60, 'Corpus Christi', true);
  desdePascua(68, 'Sagrado Corazón', true);
  emiliani(6, 29, 'San Pedro y San Pablo');
  fijo(7, 20, 'Día de la Independencia');
  fijo(8, 7, 'Batalla de Boyacá');
  emiliani(8, 15, 'Asunción de la Virgen');
  emiliani(10, 12, 'Día de la Raza');
  emiliani(11, 1, 'Todos los Santos');
  emiliani(11, 11, 'Independencia de Cartagena');
  fijo(12, 8, 'Inmaculada Concepción');
  fijo(12, 25, 'Navidad');

  // Una fecha puede coincidir (p. ej. 2025-06-30): se fusiona en una sola entrada.
  const porFecha = new Map<FechaISO, string>();
  for (const f of lista) {
    const previo = porFecha.get(f.fecha);
    porFecha.set(f.fecha, previo ? `${previo} / ${f.nombre}` : f.nombre);
  }
  return [...porFecha.entries()]
    .map(([fecha, nombre]) => ({ fecha, nombre }))
    .sort((x, y) => (x.fecha < y.fecha ? -1 : 1));
}

const registro = new Map<string, CalendarioFestivos>([['CO', festivosColombia]]);
const cache = new Map<string, Set<FechaISO>>();

/** Registra el calendario de festivos de otro país (código ISO 3166-1 alfa-2). */
export function registrarCalendario(pais: string, calendario: CalendarioFestivos): void {
  const codigo = pais.toUpperCase();
  registro.set(codigo, calendario);
  for (const k of [...cache.keys()]) if (k.startsWith(`${codigo}:`)) cache.delete(k);
}

export function paisesSoportados(): string[] {
  return [...registro.keys()];
}

export function festivosDe(pais: string, anio: number): Festivo[] {
  const cal = registro.get(pais.toUpperCase());
  if (!cal) throw new RangeError(`No hay calendario de festivos para el país: ${pais}`);
  return cal(anio);
}

export function esFestivo(fecha: FechaISO, pais = 'CO'): boolean {
  const codigo = pais.toUpperCase();
  const anio = Number(fecha.slice(0, 4));
  const clave = `${codigo}:${anio}`;
  let set = cache.get(clave);
  if (!set) {
    set = new Set(festivosDe(codigo, anio).map((f) => f.fecha));
    cache.set(clave, set);
  }
  return set.has(fecha);
}
