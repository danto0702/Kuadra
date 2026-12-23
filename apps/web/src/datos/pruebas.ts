import { KuadraDB } from './db';
import { ApiSimulada, ID_ORG, ID_PERFIL, idRuta } from './apiSimulada';
import type { OpcionesSimulada } from './apiSimulada';
import { reemplazarEstado } from './sync';
import type { ContextoActivo } from './tipos';
import type { Reloj } from './reloj';

/** Ayudas SOLO para pruebas: base nueva, API simulada ya autenticada y ruta descargada. */
let contador = 0;
/** Base sin llave, como la de la app antes de entrar. */
export function dbSinLlave(): KuadraDB {
  contador += 1;
  return new KuadraDB(`prueba-${contador}-${Math.random().toString(36).slice(2)}`);
}

export function dbNueva(): KuadraDB {
  const db = dbSinLlave();
  db.abrirCifrado(crypto.getRandomValues(new Uint8Array(32)));
  return db;
}

export function relojManual(
  inicio = Date.parse('2026-12-21T15:00:00Z'),
): Reloj & { avanzar(ms: number): void } {
  let t = inicio;
  return {
    ahora: () => t,
    avanzar(ms: number) {
      t += ms;
    },
  };
}

export async function escenario(opciones: OpcionesSimulada = {}) {
  const db = dbNueva();
  const api = new ApiSimulada(opciones);
  await api.acceso('demo', '123456');
  const datos = await api.descargar_ruta(idRuta(1));
  await reemplazarEstado(db, datos);
  const contexto: ContextoActivo = {
    org_id: ID_ORG,
    org_nombre: datos.org.nombre,
    ruta_id: idRuta(1),
    ruta_nombre: 'Ruta Centro (ficticia)',
    rol: 'cobrador',
    perfil_id: ID_PERFIL,
  };
  await db.guardarMeta('contexto', contexto);
  let n = 0;
  const nuevoId = () => `00000000-0000-7000-8000-${String((n += 1)).padStart(12, '0')}`;
  return { db, api, contexto, datos, nuevoId };
}
