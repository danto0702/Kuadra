export type Tema = 'normal' | 'sol';
export const CLAVE_TEMA = 'kuadra.tema';

export function leerTema(): Tema {
  try {
    return localStorage.getItem(CLAVE_TEMA) === 'sol' ? 'sol' : 'normal';
  } catch {
    return 'normal';
  }
}

export function aplicarTema(tema: Tema): void {
  if (tema === 'sol') document.documentElement.dataset.tema = 'sol';
  else delete document.documentElement.dataset.tema;
}

export function guardarTema(tema: Tema): void {
  try {
    localStorage.setItem(CLAVE_TEMA, tema);
  } catch {
    /* almacenamiento no disponible: el tema solo dura la sesión */
  }
  aplicarTema(tema);
}

export function aplicarTemaGuardado(): void {
  aplicarTema(leerTema());
}
