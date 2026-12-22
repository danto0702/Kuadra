/**
 * Lo que el teléfono recuerda del pago en línea: qué empresa lo inició y el aviso del regreso,
 * que no se pierde al bloquear la app ni al cambiar de empresa.
 */
import type { KuadraDB } from './db';

export interface IntentoLocal {
  referencia: string;
  org_id: string;
  org_nombre: string;
}

export interface Regreso {
  referencia: string;
  /** Id de la transacción de Wompi; puede faltar. */
  id: string | null;
}

const INTENTOS = 'pago_intentos';
const REGRESO = 'pago_regreso';

export async function recordarIntento(db: KuadraDB, intento: IntentoLocal): Promise<void> {
  const previos = (await db.leerMeta<IntentoLocal[]>(INTENTOS)) ?? [];
  await db.guardarMeta(INTENTOS, [intento, ...previos].slice(0, 10));
  await olvidarRegreso(db);
}

export async function intentoDe(
  db: KuadraDB,
  referencia: string,
): Promise<IntentoLocal | undefined> {
  const todos = (await db.leerMeta<IntentoLocal[]>(INTENTOS)) ?? [];
  return todos.find((x) => x.referencia === referencia);
}

export const guardarRegreso = (db: KuadraDB, r: Regreso) => db.guardarMeta(REGRESO, r);
export const leerRegreso = (db: KuadraDB) => db.leerMeta<Regreso>(REGRESO);
export const olvidarRegreso = (db: KuadraDB) => db.meta.delete(REGRESO);
