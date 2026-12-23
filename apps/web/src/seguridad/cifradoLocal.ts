/**
 * Cifrado en reposo de la base local (docs/SEGURIDAD_LOCAL.md).
 *
 * Cada fila se guarda con su llave primaria y sus campos indexados en claro, y el resto cifrado
 * con XChaCha20-Poly1305 (nonce aleatorio por fila; el nombre de la tabla va autenticado). El
 * cifrador es síncrono a propósito: esperar a WebCrypto dentro de una transacción de IndexedDB
 * la cierra.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import type { DBCore, DBCoreCursor, DBCoreTable, Middleware } from 'dexie';
import { leerFoto } from '../datos/imagen';

/** Tablas que no pasan por aquí: `sesion` ya guarda su propio sobre cifrado. */
const EN_CLARO = new Set(['sesion']);
/** Campo de la fila guardada con el nonce y el cifrado. */
export const CAMPO_CIFRADO = '_cifrado';
/** Marca en `meta`: la base viene de una versión sin cifrado y aún tiene filas en claro. */
export const POR_CIFRAR = 'por_cifrar';
const LARGO_NONCE = 24;

export class ErrorBaseBloqueada extends Error {
  constructor() {
    super('La app está bloqueada: desbloquéala para leer o guardar datos.');
    this.name = 'ErrorBaseBloqueada';
  }
}

export class ErrorFilaIlegible extends Error {
  constructor(tabla: string) {
    super(`No se pudo leer un registro guardado (${tabla}): está dañado o es de otra sesión.`);
    this.name = 'ErrorFilaIlegible';
  }
}

/** Para tareas de fondo: si la app se bloqueó a mitad, terminan en silencio. */
export function ignorarBloqueo(err: unknown): void {
  if (!(err instanceof ErrorBaseBloqueada)) throw err;
}

type Fila = Record<string, unknown>;

const codificador = new TextEncoder();
const decodificador = new TextDecoder();

const tipoDe = (v: unknown) => Object.prototype.toString.call(v);

/**
 * JSON convertiría en silencio un Blob, una fecha o un Map: mejor fallar. (Sin `replacer`, que
 * frena mucho a JSON.stringify.)
 */
function exigirDatos(valor: unknown, campo: string): void {
  if (!valor || typeof valor !== 'object') return;
  if (Array.isArray(valor)) {
    for (const x of valor) exigirDatos(x, campo);
  } else if (tipoDe(valor) === '[object Object]') {
    for (const x of Object.values(valor)) exigirDatos(x, campo);
  } else {
    throw new TypeError(`La base local no puede guardar ${tipoDe(valor)} en "${campo}".`);
  }
}

/**
 * Formato: largo de la cabecera (4 bytes), cabecera JSON y luego los bytes de los campos
 * Uint8Array de primer nivel, sin pasar por base64. `u` recuerda los campos en `undefined`.
 */
function serializar(fila: Fila): Uint8Array {
  const v: Fila = {};
  const u: string[] = [];
  const bytes: Array<[string, Uint8Array]> = [];
  for (const [clave, valor] of Object.entries(fila)) {
    if (valor === undefined) u.push(clave);
    else if (tipoDe(valor) === '[object Uint8Array]') bytes.push([clave, valor as Uint8Array]);
    else {
      exigirDatos(valor, clave);
      v[clave] = valor;
    }
  }
  const b = bytes.map(([clave, x]) => [clave, x.length]);
  const cabeza = codificador.encode(JSON.stringify({ v, u, b }));
  const salida = new Uint8Array(4 + cabeza.length + bytes.reduce((s, [, x]) => s + x.length, 0));
  new DataView(salida.buffer).setUint32(0, cabeza.length);
  salida.set(cabeza, 4);
  let pos = 4 + cabeza.length;
  for (const [, x] of bytes) {
    salida.set(x, pos);
    pos += x.length;
  }
  return salida;
}

function deserializar(datos: Uint8Array): Fila {
  const largo = new DataView(datos.buffer, datos.byteOffset).getUint32(0);
  const { v, u, b } = JSON.parse(decodificador.decode(datos.subarray(4, 4 + largo))) as {
    v: Fila;
    u: string[];
    b: Array<[string, number]>;
  };
  for (const clave of u) v[clave] = undefined;
  let pos = 4 + largo;
  for (const [clave, n] of b) {
    v[clave] = datos.slice(pos, pos + n);
    pos += n;
  }
  return v;
}

/** Fila que se guarda: `externos` (llave e índices) en claro y lo demás cifrado. No muta `fila`. */
function cerrar(llave: Uint8Array, tabla: string, externos: string[], fila: Fila): Fila {
  const fuera: Fila = {};
  const dentro: Fila = { ...fila };
  for (const campo of externos) {
    if (dentro[campo] === undefined) continue;
    fuera[campo] = dentro[campo];
    delete dentro[campo];
  }
  const nonce = crypto.getRandomValues(new Uint8Array(LARGO_NONCE));
  const cifrado = xchacha20poly1305(llave, nonce, codificador.encode(tabla)).encrypt(
    serializar(dentro),
  );
  const sobre = new Uint8Array(LARGO_NONCE + cifrado.length);
  sobre.set(nonce);
  sobre.set(cifrado, LARGO_NONCE);
  fuera[CAMPO_CIFRADO] = sobre;
  return fuera;
}

/**
 * Filas ya descifradas de una tabla, identificadas por nonce y sello. Solo en memoria: se vacía al
 * bloquear, al vaciar la tabla o al llenarse. Descifrar miles de cuotas en cada cambio de la ruta
 * es lento en un teléfono modesto.
 */
export type CacheFilas = Map<string, Map<string, Fila>>;
const MAX_EN_CACHE = 50_000;

/** Bytes como cadena, para usarlos de clave. (`apply` es mucho más rápido que expandirlos.) */
const texto = (bytes: Uint8Array) => String.fromCharCode.apply(null, bytes as unknown as number[]);

/** Copia propia para quien lee: si la muta, no contamina lo guardado. */
function copiar<T>(valor: T): T {
  if (!valor || typeof valor !== 'object') return valor;
  if (Array.isArray(valor)) return valor.map(copiar) as T;
  const salida = { ...(valor as Fila) };
  for (const clave in salida) {
    if (salida[clave] && typeof salida[clave] === 'object') salida[clave] = copiar(salida[clave]);
  }
  return salida as T;
}

function abrir(
  llave: Uint8Array,
  tabla: string,
  aad: Uint8Array,
  guardada: Fila,
  cache: Map<string, Fila>,
): Fila {
  try {
    const sobre = guardada[CAMPO_CIFRADO] as Uint8Array;
    const id = texto(sobre.subarray(0, LARGO_NONCE)) + texto(sobre.subarray(-16));
    let dentro = cache.get(id);
    if (!dentro) {
      dentro = deserializar(
        xchacha20poly1305(llave, sobre.subarray(0, LARGO_NONCE), aad).decrypt(
          sobre.subarray(LARGO_NONCE),
        ),
      );
      // Las filas con bytes (fotos) no se guardan: pesan y se leen poco.
      if (!Object.values(dentro).some((x) => ArrayBuffer.isView(x))) {
        if (cache.size >= MAX_EN_CACHE) cache.clear();
        cache.set(id, dentro);
        dentro = copiar(dentro);
      }
    } else dentro = copiar(dentro);
    for (const campo in guardada) {
      if (campo !== CAMPO_CIFRADO) dentro[campo] = guardada[campo];
    }
    return dentro;
  } catch {
    throw new ErrorFilaIlegible(tabla);
  }
}

/**
 * Cursor que entrega las filas descifradas; lo demás se hereda del original. El descifrado de
 * cada posición se hace una sola vez.
 */
function envolverCursor(cursor: DBCoreCursor, leer: (f: unknown) => unknown): DBCoreCursor {
  let cruda: unknown;
  let clara: unknown;
  return Object.create(cursor, {
    key: { get: () => cursor.key as unknown },
    primaryKey: { get: () => cursor.primaryKey as unknown },
    value: {
      get: () => {
        const actual = cursor.value as unknown;
        if (actual !== cruda) {
          clara = leer(actual);
          cruda = actual;
        }
        return clara;
      },
    },
  }) as DBCoreCursor;
}

/**
 * Durante una actualización de esquema no hay llave y solo se tocan bases anteriores al cifrado,
 * que ya estaban en claro: esas operaciones pasan sin cambios y `cifrarBasePrevia` las cifra al
 * desbloquear. Una actualización futura NO debe leer ni escribir filas ya cifradas.
 */
const actualizandoEsquema = (trans: unknown) => (trans as IDBTransaction).mode === 'versionchange';

function cifrarTabla(
  tabla: DBCoreTable,
  obtener: () => Uint8Array | null,
  filas: CacheFilas,
): DBCoreTable {
  const { primaryKey, indexes } = tabla.schema;
  const externos = [primaryKey, ...indexes].map((i) => i.keyPath as string);
  const llave = () => {
    const actual = obtener();
    if (!actual) throw new ErrorBaseBloqueada();
    return actual;
  };
  const aad = codificador.encode(tabla.name);
  const cache = filas.get(tabla.name) ?? new Map<string, Fila>();
  filas.set(tabla.name, cache);
  const leer = (f: unknown) =>
    f === undefined ? f : abrir(llave(), tabla.name, aad, f as Fila, cache);
  return {
    ...tabla,
    mutate(req) {
      // Vaciar la tabla (o un rango) deja sus filas descifradas sin dueño.
      if (req.type === 'deleteRange') cache.clear();
      if ((req.type !== 'add' && req.type !== 'put') || actualizandoEsquema(req.trans)) {
        return tabla.mutate(req);
      }
      const values = req.values.map((f) => cerrar(llave(), tabla.name, externos, f as Fila));
      // `changeSpec` y `criteria` llevan datos en claro: no bajan.
      return tabla.mutate({
        ...req,
        values,
        ...(req.type === 'put' ? { changeSpec: undefined, criteria: undefined } : {}),
      });
    },
    get: (req) =>
      actualizandoEsquema(req.trans) ? tabla.get(req) : tabla.get(req).then((f) => leer(f)),
    getMany: (req) =>
      actualizandoEsquema(req.trans)
        ? tabla.getMany(req)
        : tabla.getMany(req).then((filas) => filas.map(leer)),
    query: (req) =>
      !req.values || actualizandoEsquema(req.trans)
        ? tabla.query(req)
        : tabla.query(req).then((r) => ({ ...r, result: r.result.map(leer) })),
    openCursor: (req) =>
      !req.values || actualizandoEsquema(req.trans)
        ? tabla.openCursor(req)
        : tabla.openCursor(req).then((c) => (c ? envolverCursor(c, leer) : c)),
  };
}

export function middlewareCifrado(
  llave: () => Uint8Array | null,
  filas: CacheFilas,
): Middleware<DBCore> {
  return {
    stack: 'dbcore',
    name: 'CifradoLocal',
    create: (abajo) => ({
      ...abajo,
      table: (nombre) =>
        EN_CLARO.has(nombre) ? abajo.table(nombre) : cifrarTabla(abajo.table(nombre), llave, filas),
    }),
  };
}

function pedir<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/**
 * Cifra, en una sola transacción, las filas que una versión anterior dejó en claro. Si se
 * interrumpe no cambia nada y se repite en el siguiente desbloqueo.
 */
export async function cifrarBasePrevia(
  idb: IDBDatabase,
  obtener: () => Uint8Array | null,
): Promise<void> {
  // Los Blob se leen antes: esperar dentro de la transacción la cerraría.
  const viejas = await pedir(
    idb.transaction('fotos').objectStore('fotos').getAll() as IDBRequest<Fila[]>,
  );
  const fotos = new Map<unknown, { datos: Uint8Array; tipo: string }>();
  for (const f of viejas) {
    if (f.blob !== undefined) fotos.set(f.path, await leerFoto(f.blob as Blob));
  }

  const tablas = [...idb.objectStoreNames].filter((n) => !EN_CLARO.has(n));
  const tx = idb.transaction(tablas, 'readwrite');
  let fallo: unknown;
  const fin = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(fallo ?? tx.error);
  });
  for (const nombre of tablas) {
    const store = tx.objectStore(nombre);
    const externos = [
      store.keyPath as string,
      ...[...store.indexNames].map((i) => store.index(i).keyPath as string),
    ];
    const recorrido = store.openCursor();
    recorrido.onsuccess = () => {
      const cursor = recorrido.result;
      if (!cursor) return;
      try {
        let fila = cursor.value as Fila;
        if (nombre === 'meta' && fila.clave === POR_CIFRAR) cursor.delete();
        else if (!fila[CAMPO_CIFRADO]) {
          if (nombre === 'fotos' && 'blob' in fila) {
            const foto = fotos.get(fila.path);
            if (!foto) throw new Error('Apareció una foto nueva: vuelve a desbloquear.');
            const { blob: _blob, ...resto } = fila;
            void _blob;
            fila = { ...resto, ...foto };
          }
          // Duplicaba el Blob que ya está en la cola de fotos.
          if (nombre === 'gastos') delete fila.foto;
          const llave = obtener();
          if (!llave) throw new ErrorBaseBloqueada();
          cursor.update(cerrar(llave, nombre, externos, fila));
        }
        cursor.continue();
      } catch (err) {
        fallo = err;
        tx.abort();
      }
    };
  }
  await fin;
}
