/** Elecciones del asistente en este teléfono. No guardan nada de lo que se dice. */
export type ModoVoz = 'voz' | 'escribir';

const CLAVE_MODO = 'kuadra.voz';
const CLAVE_PLEGADO = 'kuadra.asistente.plegado';
const CLAVE_SILENCIO = 'kuadra.asistente.silencio';

function leer(clave: string): string | null {
  try {
    return localStorage.getItem(clave);
  } catch {
    return null;
  }
}

function guardar(clave: string, valor: string): void {
  try {
    localStorage.setItem(clave, valor);
  } catch {
    /* sin almacenamiento: dura lo que dure la pantalla */
  }
}

export function leerModoVoz(): ModoVoz | null {
  const v = leer(CLAVE_MODO);
  return v === 'voz' || v === 'escribir' ? v : null;
}
export const guardarModoVoz = (m: ModoVoz) => guardar(CLAVE_MODO, m);
export const leerPlegado = () => leer(CLAVE_PLEGADO) === '1';
export const guardarPlegado = (v: boolean) => guardar(CLAVE_PLEGADO, v ? '1' : '0');
export const leerSilencio = () => leer(CLAVE_SILENCIO) === '1';
export const guardarSilencio = (v: boolean) => guardar(CLAVE_SILENCIO, v ? '1' : '0');
