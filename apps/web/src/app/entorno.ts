import type { ApiKuadra } from '../datos/api';
import { KuadraDB, NOMBRE_DB, NOMBRE_DB_DEMO } from '../datos/db';

export interface Entorno {
  db: KuadraDB;
  api: ApiKuadra;
  demo: boolean;
}

const CLAVE_DEMO = 'kuadra.demo';

/**
 * Modo demostración: ?demo=1 en la dirección o elegido antes en este navegador.
 * Si viene en la dirección se recuerda, porque al navegar dentro de la app la dirección cambia.
 */
export function esDemo(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get('demo') === '1') {
      window.localStorage.setItem(CLAVE_DEMO, '1');
      return true;
    }
    return window.localStorage.getItem(CLAVE_DEMO) === '1';
  } catch {
    return false;
  }
}

export function activarDemo(): void {
  window.localStorage.setItem(CLAVE_DEMO, '1');
}

export function desactivarDemo(): void {
  window.localStorage.removeItem(CLAVE_DEMO);
}

/** La demostración usa su propia base local y datos ficticios en memoria: nunca toca datos reales. */
export async function crearEntorno(demo: boolean): Promise<Entorno> {
  if (demo) {
    const { ApiSimulada } = await import('../datos/apiSimulada');
    // La demostración entra como administradora (rol por defecto): muestra la bandeja y la oficina.
    const api = new ApiSimulada({ clientes: 40, bandeja: 36 });
    // Permite a las pruebas de extremo a extremo inspeccionar lo que "recibió el servidor".
    (window as unknown as { __kuadraDemo?: unknown }).__kuadraDemo = api;
    return { db: new KuadraDB(NOMBRE_DB_DEMO), api, demo: true };
  }
  const { ApiSupabase } = await import('../datos/apiSupabase');
  return { db: new KuadraDB(NOMBRE_DB), api: new ApiSupabase(), demo: false };
}
