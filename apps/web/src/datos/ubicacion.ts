import type { Ubicacion } from './operaciones';

/** GPS opcional: nunca bloquea. Si no hay permiso, señal o tarda, devuelve null. */
export function obtenerUbicacion(
  esperaMs = 4000,
  /** Para guardar la ubicación de un cliente: GPS fino y sin posiciones viejas. */
  precisa = false,
): Promise<Ubicacion | null> {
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
        { enableHighAccuracy: precisa, timeout: esperaMs, maximumAge: precisa ? 0 : 60_000 },
      );
    } catch {
      window.clearTimeout(tope);
      resolver(null);
    }
  });
}
