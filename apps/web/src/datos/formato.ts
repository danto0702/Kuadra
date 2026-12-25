import { formatearPesos, pesos } from '@kuadra/dominio';

/** "2026-12-21" -> "21 dic". Sin zonas horarias: es una fecha de calendario. */
export function fechaCorta(iso: string): string {
  const [a, m, d] = iso.split('-').map(Number);
  if (!a || !m || !d) return iso;
  return new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(a, m - 1, d)))
    .replace('.', '');
}

/** "2027-01-01" -> "viernes, 1 de enero de 2027". */
export function fechaLarga(iso: string): string {
  const [a, m, d] = iso.split('-').map(Number);
  if (!a || !m || !d) return iso;
  return new Intl.DateTimeFormat('es-CO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(a, m - 1, d)));
}

export function horaCorta(ms: number, zona = 'America/Bogota'): string {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: zona,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(ms));
}

/** Solo dígitos -> entero (pesos). Vacío = 0. */
export function aEntero(texto: string): number {
  const d = texto.replace(/\D/g, '');
  return d ? Number(d) : 0;
}

/** "$ 25.000" a partir de un entero de pesos. */
export function pesosTxt(n: number): string {
  return formatearPesos(pesos(Math.round(n)));
}
