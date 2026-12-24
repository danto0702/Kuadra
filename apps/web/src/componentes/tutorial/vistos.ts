import { CLAVE_GUIAS_DEMO } from '../../ayuda/vistas';

/** Quién ya vio el tutorial en este dispositivo: solo identificador de perfil y rol. */
const CLAVE = 'kuadra.tutorial';
/** La demostración lleva su cuenta aparte: se borra cada vez que alguien elige un perfil. */
const CLAVE_DEMO = 'kuadra.demo.tutorial';

/** Respaldo en memoria si el navegador no deja guardar: así no se repite en cada pantalla. */
const enMemoria = new Set<string>();

function leer(clave: string): string[] {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(clave) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function tutorialVisto(perfilId: string, rol: string, demo = false): boolean {
  const marca = `${perfilId}:${rol}`;
  return enMemoria.has(marca) || leer(demo ? CLAVE_DEMO : CLAVE).includes(marca);
}

export function marcarTutorialVisto(perfilId: string, rol: string, demo = false): void {
  const clave = demo ? CLAVE_DEMO : CLAVE;
  const marca = `${perfilId}:${rol}`;
  try {
    const lista = leer(clave);
    if (!lista.includes(marca)) {
      window.localStorage.setItem(clave, JSON.stringify([...lista, marca]));
    }
  } catch {
    enMemoria.add(marca);
  }
}

/** Solo los de la demostración: cada visita a un perfil vuelve a mostrar su recorrido. */
export function olvidarTutoriales(): void {
  enMemoria.clear();
  try {
    window.localStorage.removeItem(CLAVE_DEMO);
    window.localStorage.removeItem(CLAVE_GUIAS_DEMO);
  } catch {
    // Sin almacenamiento no había nada guardado.
  }
}
