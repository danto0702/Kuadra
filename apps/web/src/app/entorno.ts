import type { ApiKuadra } from '../datos/api';
import { KuadraDB, NOMBRE_DB, NOMBRE_DB_DEMO } from '../datos/db';
import { olvidarTutoriales } from '../componentes/tutorial/vistos';
import { PERFILES_ELEGIBLES } from './perfiles';
import type { PerfilElegible } from './perfiles';

export interface Entorno {
  db: KuadraDB;
  api: ApiKuadra;
  demo: boolean;
  /** Demostración abierta al público: el visitante elige el perfil. Sin él, el rol es fijo. */
  prepararDemo?(perfil: PerfilElegible): void;
}

const CLAVE_DEMO = 'kuadra.demo';
/** Opciones de la demostración: `&rol=admin|supervisor|cobrador` (rol fijo) y `&ciego=1`. */
const CLAVE_ROL = 'kuadra.demo.rol';
const CLAVE_FIJO = 'kuadra.demo.fijo';
const CLAVE_CIEGO = 'kuadra.demo.ciego';
/** `&vacia=1`: empresa recién creada, sin nada configurado. */
const CLAVE_VACIA = 'kuadra.demo.vacia';
/** `&suscripcion=gracia|solo_lectura|por_vencer|activa` y `&plataforma=1`. */
const CLAVE_PLAN = 'kuadra.demo.suscripcion';
const CLAVE_PLATAFORMA = 'kuadra.demo.plataforma';
/** `&wompi=1` (o `pruebas`): pago en línea simulado. Sin él, como sin llaves. */
const CLAVE_WOMPI = 'kuadra.demo.wompi';

const VARIANTES = ['prueba', 'por_vencer', 'activa', 'gracia', 'solo_lectura'] as const;
const perfilDe = (v: string | null) => PERFILES_ELEGIBLES.find((x) => x === v);
const variantePlan = (v: string | null) => VARIANTES.find((x) => x === v);

/**
 * Modo demostración: ?demo=1 en la dirección o elegido antes en este navegador.
 * Si viene en la dirección se recuerda, porque al navegar dentro de la app la dirección cambia.
 */
export function esDemo(): boolean {
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.get('demo') === '1') {
      window.localStorage.setItem(CLAVE_DEMO, '1');
      const fijo = !!q.get('rol') || q.get('vacia') === '1' || q.get('plataforma') === '1';
      // Sin rol en la dirección se conserva el que el visitante ya eligió.
      if (fijo) window.localStorage.setItem(CLAVE_ROL, perfilDe(q.get('rol')) ?? 'admin');
      else if (window.localStorage.getItem(CLAVE_FIJO) === '1') {
        window.localStorage.removeItem(CLAVE_ROL);
      }
      window.localStorage.setItem(CLAVE_FIJO, fijo ? '1' : '0');
      window.localStorage.setItem(CLAVE_CIEGO, q.get('ciego') === '1' ? '1' : '0');
      window.localStorage.setItem(CLAVE_VACIA, q.get('vacia') === '1' ? '1' : '0');
      window.localStorage.setItem(CLAVE_PLAN, q.get('suscripcion') ?? '');
      window.localStorage.setItem(CLAVE_PLATAFORMA, q.get('plataforma') === '1' ? '1' : '0');
      window.localStorage.setItem(CLAVE_WOMPI, q.get('wompi') ?? '');
      return true;
    }
    // `?correo=1` es la entrada de los dueños: siempre a su cuenta real.
    if (q.get('correo') === '1') {
      desactivarDemo();
      return false;
    }
    // Haber visto la demostración no debe impedir entrar al panel real.
    if (
      /^\/plataforma(\/|$)/.test(window.location.pathname) &&
      window.localStorage.getItem(CLAVE_PLATAFORMA) !== '1'
    ) {
      return false;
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
  window.localStorage.removeItem(CLAVE_ROL);
  window.localStorage.removeItem(CLAVE_FIJO);
  window.localStorage.removeItem(CLAVE_CIEGO);
  window.localStorage.removeItem(CLAVE_VACIA);
  window.localStorage.removeItem(CLAVE_PLAN);
  window.localStorage.removeItem(CLAVE_PLATAFORMA);
  window.localStorage.removeItem(CLAVE_WOMPI);
  olvidarTutoriales();
}

/** La demostración usa su propia base local y datos ficticios en memoria: nunca toca datos reales. */
export async function crearEntorno(demo: boolean): Promise<Entorno> {
  if (demo) {
    const { ApiSimulada } = await import('../datos/apiSimulada');
    const rol = perfilDe(window.localStorage.getItem(CLAVE_ROL)) ?? 'admin';
    const abierta = window.localStorage.getItem(CLAVE_FIJO) !== '1';
    const config: Record<string, unknown> =
      window.localStorage.getItem(CLAVE_CIEGO) === '1' ? { arqueo_ciego: true } : {};
    const vacia = window.localStorage.getItem(CLAVE_VACIA) === '1';
    const wompi = window.localStorage.getItem(CLAVE_WOMPI);
    const api = new ApiSimulada({
      wompi: wompi === '1' ? 'activo' : wompi === 'pruebas' ? 'pruebas' : undefined,
      vacia,
      clientes: 40,
      bandeja: 36,
      bandejaCajaCerrada: true,
      rol,
      jornada: abierta,
      config,
      suscripcion: variantePlan(window.localStorage.getItem(CLAVE_PLAN)),
      plataforma: window.localStorage.getItem(CLAVE_PLATAFORMA) === '1',
    });
    // Permite a las pruebas de extremo a extremo inspeccionar lo que "recibió el servidor".
    (window as unknown as { __kuadraDemo?: unknown }).__kuadraDemo = api;
    // La empresa vacía usa otra base local para no mezclarse con la demostración normal.
    const nombre = vacia ? `${NOMBRE_DB_DEMO}-vacia` : NOMBRE_DB_DEMO;
    const db = new KuadraDB(nombre);
    if (!abierta) return { db, api, demo: true };
    api.usarPerfil(rol);
    return {
      db,
      api,
      demo: true,
      prepararDemo: (perfil) => {
        activarDemo();
        window.localStorage.setItem(CLAVE_ROL, perfil);
        api.usarPerfil(perfil);
      },
    };
  }
  const { ApiSupabase } = await import('../datos/apiSupabase');
  return { db: new KuadraDB(NOMBRE_DB), api: new ApiSupabase(), demo: false };
}
