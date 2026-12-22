export type RutaPublica = '/planes' | '/activar' | '/clave';

/** Rutas que no necesitan sesión ni base local. */
export function rutaPublica(pathname: string): RutaPublica | null {
  const limpia = pathname.replace(/\/+$/, '');
  return limpia === '/planes' || limpia === '/activar' || limpia === '/clave' ? limpia : null;
}
