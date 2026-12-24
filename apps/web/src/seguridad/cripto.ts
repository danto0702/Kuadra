import type { Tokens } from '../datos/tipos';

/**
 * Cifrado de la sesión local.
 *
 *  - PIN -> PBKDF2-SHA256 (≥ 310.000 iteraciones, sal aleatoria) -> llave KEK (AES-GCM 256).
 *  - Una llave de datos (DEK) aleatoria cifra los tokens. La DEK se guarda envuelta (cifrada)
 *    por la KEK del PIN y, si el usuario lo activa, también por una llave derivada de WebAuthn PRF.
 *  - Verificar el PIN = intentar descifrar: con un PIN incorrecto AES-GCM falla la autenticación.
 *  - De la DEK sale además (HKDF) la llave que cifra la base local (cifradoLocal.ts).
 */
export const ITERACIONES_PBKDF2 = 310_000;

export class ErrorPinIncorrecto extends Error {
  constructor() {
    super('PIN incorrecto');
    this.name = 'ErrorPinIncorrecto';
  }
}

export interface BoveBio {
  id_credencial: string;
  sal_prf: string;
  iv: string;
  dek: string;
}

/** Lo que se guarda en la tabla `sesion` de IndexedDB. */
export interface RegistroBoveda {
  id: 'actual';
  version: 1;
  iteraciones: number;
  sal: string;
  iv_dek: string;
  dek_pin: string;
  iv_datos: string;
  datos: string;
  usuario: string;
  perfil_id: string;
  nombre: string;
  /** ISO del primer acceso de esta sesión local. */
  inicio: string;
  intentos_fallidos: number;
  bio?: BoveBio;
  [campo: string]: unknown;
}

const codificador = new TextEncoder();
const decodificador = new TextDecoder();

export function aB64(bytes: Uint8Array | ArrayBuffer): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s);
}

export function deB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const u = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i += 1) u[i] = s.charCodeAt(i);
  return u;
}

function aleatorio(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)));
}

export async function derivarKek(
  pin: string,
  sal: Uint8Array<ArrayBuffer>,
  iteraciones: number,
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', codificador.encode(pin), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: iteraciones },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function cifrar(llave: CryptoKey, datos: Uint8Array<ArrayBuffer>) {
  const iv = aleatorio(12);
  const cifrado = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, llave, datos);
  return { iv: aB64(iv), cifrado: aB64(cifrado) };
}

async function descifrar(llave: CryptoKey, iv: string, cifrado: string): Promise<Uint8Array> {
  const claro = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: deB64(iv) },
    llave,
    deB64(cifrado),
  );
  return new Uint8Array(claro);
}

async function importarDek(raw: Uint8Array<ArrayBuffer>, extraible = false): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, extraible, [
    'encrypt',
    'decrypt',
  ]);
}

export interface Boveda {
  registro: RegistroBoveda;
  /** Llave de datos en memoria mientras la app está desbloqueada. */
  dek: CryptoKey;
  /** Llave de la base local: la misma al abrir con PIN o con biometría. */
  llaveLocal: Uint8Array;
  tokens: Tokens;
}

/** Deriva la llave de la base local y borra los bytes de la DEK, que ya no se necesitan. */
async function derivarLlaveLocal(dekRaw: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey('raw', dekRaw, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: codificador.encode('kuadra-base-local'),
    },
    base,
    256,
  );
  dekRaw.fill(0);
  return new Uint8Array(bits);
}

export interface PerfilBoveda {
  usuario: string;
  perfil_id: string;
  nombre: string;
}

/** Crea la bóveda tras el primer acceso con red. */
export async function crearBoveda(
  pin: string,
  tokens: Tokens,
  perfil: PerfilBoveda,
  ahoraIso: string,
): Promise<Boveda> {
  const iteraciones = ITERACIONES_PBKDF2;
  const sal = aleatorio(16);
  const kek = await derivarKek(pin, sal, iteraciones);
  const dekRaw = aleatorio(32);
  const dek = await importarDek(dekRaw);
  const envuelta = await cifrar(kek, dekRaw);
  const datos = await cifrar(dek, codificador.encode(JSON.stringify(tokens)));
  const registro: RegistroBoveda = {
    id: 'actual',
    version: 1,
    iteraciones,
    sal: aB64(sal),
    iv_dek: envuelta.iv,
    dek_pin: envuelta.cifrado,
    iv_datos: datos.iv,
    datos: datos.cifrado,
    usuario: perfil.usuario,
    perfil_id: perfil.perfil_id,
    nombre: perfil.nombre,
    inicio: ahoraIso,
    intentos_fallidos: 0,
  };
  return { registro, dek, llaveLocal: await derivarLlaveLocal(dekRaw), tokens };
}

/** Abre la bóveda con el PIN. Lanza ErrorPinIncorrecto si no corresponde. */
export async function abrirBoveda(registro: RegistroBoveda, pin: string): Promise<Boveda> {
  try {
    const kek = await derivarKek(pin, deB64(registro.sal), registro.iteraciones);
    const dekRaw = await descifrar(kek, registro.iv_dek, registro.dek_pin);
    const dek = await importarDek(dekRaw as Uint8Array<ArrayBuffer>);
    const tokens = await leerTokens(registro, dek);
    const llaveLocal = await derivarLlaveLocal(dekRaw as Uint8Array<ArrayBuffer>);
    return { registro, dek, llaveLocal, tokens };
  } catch {
    throw new ErrorPinIncorrecto();
  }
}

/** Vuelve a cifrar los tokens (p. ej. tras renovarlos) con la misma llave. */
export async function actualizarTokens(
  registro: RegistroBoveda,
  dek: CryptoKey,
  tokens: Tokens,
): Promise<RegistroBoveda> {
  const datos = await cifrar(dek, codificador.encode(JSON.stringify(tokens)));
  return { ...registro, iv_datos: datos.iv, datos: datos.cifrado };
}

/**
 * Cambia el PIN del teléfono: vuelve a envolver la MISMA llave de datos, así la base local, los
 * tokens y la huella siguen sirviendo. La sal se conserva (identifica la sesión entre pestañas).
 */
export async function reenvolverConPin(
  registro: RegistroBoveda,
  pinActual: string,
  pinNuevo: string,
): Promise<RegistroBoveda> {
  const sal = deB64(registro.sal);
  let dekRaw: Uint8Array;
  try {
    const kek = await derivarKek(pinActual, sal, registro.iteraciones);
    dekRaw = await descifrar(kek, registro.iv_dek, registro.dek_pin);
  } catch {
    throw new ErrorPinIncorrecto();
  }
  try {
    const nueva = await derivarKek(pinNuevo, sal, registro.iteraciones);
    const env = await cifrar(nueva, dekRaw as Uint8Array<ArrayBuffer>);
    return { ...registro, iv_dek: env.iv, dek_pin: env.cifrado, intentos_fallidos: 0 };
  } finally {
    dekRaw.fill(0);
  }
}

/** Vuelve a leer los tokens de un registro (otra pestaña pudo renovarlos). */
export async function leerTokens(registro: RegistroBoveda, dek: CryptoKey): Promise<Tokens> {
  const claro = await descifrar(dek, registro.iv_datos, registro.datos);
  return JSON.parse(decodificador.decode(claro)) as Tokens;
}

// ------------------------------------------------------------- biometría PRF
async function llaveDesdePrf(prf: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: codificador.encode('kuadra-dek'),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Envuelve la DEK con la salida PRF del autenticador (ya con la DEK abierta por PIN). */
export async function envolverConPrf(
  registro: RegistroBoveda,
  pin: string,
  prf: Uint8Array<ArrayBuffer>,
  extra: { id_credencial: string; sal_prf: string },
): Promise<RegistroBoveda> {
  let dekRaw: Uint8Array;
  try {
    const kek = await derivarKek(pin, deB64(registro.sal), registro.iteraciones);
    dekRaw = await descifrar(kek, registro.iv_dek, registro.dek_pin);
  } catch {
    throw new ErrorPinIncorrecto();
  }
  const llave = await llaveDesdePrf(prf);
  const env = await cifrar(llave, dekRaw as Uint8Array<ArrayBuffer>);
  dekRaw.fill(0);
  return { ...registro, bio: { ...extra, iv: env.iv, dek: env.cifrado } };
}

export async function abrirConPrf(
  registro: RegistroBoveda,
  prf: Uint8Array<ArrayBuffer>,
): Promise<Boveda> {
  if (!registro.bio) throw new ErrorPinIncorrecto();
  try {
    const llave = await llaveDesdePrf(prf);
    const dekRaw = await descifrar(llave, registro.bio.iv, registro.bio.dek);
    const dek = await importarDek(dekRaw as Uint8Array<ArrayBuffer>);
    const tokens = await leerTokens(registro, dek);
    const llaveLocal = await derivarLlaveLocal(dekRaw as Uint8Array<ArrayBuffer>);
    return { registro, dek, llaveLocal, tokens };
  } catch {
    throw new ErrorPinIncorrecto();
  }
}
