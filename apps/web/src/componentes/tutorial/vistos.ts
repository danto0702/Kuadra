/** Quién ya vio el tutorial en este dispositivo: solo identificador de perfil y rol. */
const CLAVE = 'kuadra.tutorial';

/** Respaldo en memoria si el navegador no deja guardar: así no se repite en cada pantalla. */
const enMemoria = new Set<string>();

function leer(): string[] {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(CLAVE) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function tutorialVisto(perfilId: string, rol: string): boolean {
  const marca = `${perfilId}:${rol}`;
  return enMemoria.has(marca) || leer().includes(marca);
}

export function marcarTutorialVisto(perfilId: string, rol: string): void {
  const marca = `${perfilId}:${rol}`;
  try {
    const lista = leer();
    if (!lista.includes(marca)) {
      window.localStorage.setItem(CLAVE, JSON.stringify([...lista, marca]));
    }
  } catch {
    enMemoria.add(marca);
  }
}
