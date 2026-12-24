import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Articulo, Guia } from './tipos';

export interface Contenido {
  articulos: Articulo[];
  guias: Guia[];
}

/** De dónde sale el contenido. Las pruebas inyectan el suyo. */
export const FuenteAyuda = createContext<() => Promise<Contenido>>(() => import('./paquete'));

export function useContenido() {
  const cargar = useContext(FuenteAyuda);
  const [contenido, setContenido] = useState<Contenido | null>(null);
  const [error, setError] = useState(false);
  const pedir = useCallback(() => {
    setError(false);
    cargar().then(setContenido, () => setError(true));
  }, [cargar]);
  useEffect(pedir, [pedir]);
  return { contenido, error, reintentar: pedir };
}

export interface ValorAyuda {
  abrirBot(): void;
  iniciarGuia(id: string): void;
  /** Guías que esta persona ya terminó en este dispositivo. */
  vistas: ReadonlySet<string>;
}

export const Ayuda = createContext<ValorAyuda>({
  abrirBot: () => undefined,
  iniciarGuia: () => undefined,
  vistas: new Set(),
});

export const useAyuda = () => useContext(Ayuda);
