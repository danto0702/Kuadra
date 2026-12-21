/** Reloj inyectable: permite pruebas deterministas. */
export interface Reloj {
  ahora(): number;
}
export const relojSistema: Reloj = { ahora: () => Date.now() };

/** Fecha 'YYYY-MM-DD' en la zona horaria dada (por defecto la de Colombia). */
export function hoyISO(ms: number, zona = 'America/Bogota'): string {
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

/** Identifica el arranque de la página: junto a performance.now() da un reloj monotónico. */
export const ARRANQUE_ID = Math.random().toString(36).slice(2);
