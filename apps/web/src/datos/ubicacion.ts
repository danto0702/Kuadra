import type { Ubicacion } from './operaciones';

/** GPS opcional: nunca bloquea. Si no hay permiso, señal o tarda, devuelve null. */
export function obtenerUbicacion(esperaMs = 4000): Promise<Ubicacion | null> {
  return new Promise((resolver) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolver(null);
    const tope = window.setTimeout(() => resolver(null), esperaMs + 500);
    try {
      navigator.geolocation.getCurrentPosition(
        (p) => {
          window.clearTimeout(tope);
          resolver({ lat: p.coords.latitude, lng: p.coords.longitude });
        },
        () => {
          window.clearTimeout(tope);
          resolver(null);
        },
        { enableHighAccuracy: false, timeout: esperaMs, maximumAge: 60_000 },
      );
    } catch {
      window.clearTimeout(tope);
      resolver(null);
    }
  });
}
