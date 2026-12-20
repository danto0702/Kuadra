import { useSyncExternalStore } from 'react';

const CONSULTA = '(min-width: 1024px)';

function suscribir(cb: () => void) {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const mq = window.matchMedia(CONSULTA);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

function instantanea(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(CONSULTA).matches;
}

/** true cuando el ancho es ≥1024px (barra lateral). */
export function useEscritorio(): boolean {
  return useSyncExternalStore(suscribir, instantanea, () => false);
}
