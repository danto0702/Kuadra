/** Guías terminadas en este dispositivo: solo identificador de perfil, rol y guía. */
const CLAVE = 'kuadra.guias';
/** La de la demostración se borra al elegir perfil, como la del tutorial. */
export const CLAVE_GUIAS_DEMO = 'kuadra.demo.guias';

const enMemoria = new Set<string>();

function leer(clave: string): string[] {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(clave) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function guiasVistas(perfilId: string, rol: string, demo: boolean): Set<string> {
  const prefijo = `${perfilId}:${rol}:`;
  return new Set(
    [...leer(demo ? CLAVE_GUIAS_DEMO : CLAVE), ...enMemoria]
      .filter((m) => m.startsWith(prefijo))
      .map((m) => m.slice(prefijo.length)),
  );
}

export function marcarGuiaVista(perfilId: string, rol: string, id: string, demo: boolean): void {
  const clave = demo ? CLAVE_GUIAS_DEMO : CLAVE;
  const marca = `${perfilId}:${rol}:${id}`;
  try {
    const lista = leer(clave);
    if (!lista.includes(marca)) {
      window.localStorage.setItem(clave, JSON.stringify([...lista, marca]));
    }
  } catch {
    enMemoria.add(marca);
  }
}
