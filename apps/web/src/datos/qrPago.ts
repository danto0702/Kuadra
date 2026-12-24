/**
 * QR y llaves de pago del negocio (`organizaciones.config`). El QR se guarda como texto
 * (`qr_contenido`); la imagen elegida se lee en el teléfono y nunca sale de él.
 */
import type { OrgConfig } from './tipos';

export const MAX_CONTENIDO_QR = 1000;
export const MAX_LLAVES = 5;
export const TIPOS_LLAVE = [
  'Bre-B',
  'Nequi',
  'Daviplata',
  'Cuenta de ahorros',
  'Cuenta corriente',
  'Otra',
] as const;

export interface Llave {
  tipo: string;
  valor: string;
}

export interface AnalisisQr {
  tipo: 'emv' | 'otro';
  nombre?: string;
  ciudad?: string;
  monto?: string;
  deUnSoloUso: boolean;
  crcValido: boolean;
}

// ------------------------------------------------------------- análisis

/** CRC-16/CCITT-FALSE, en 4 dígitos hexadecimales. */
function crcDe(bytes: Uint8Array): string {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i += 1) {
      crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

const utf8 = (texto: string) => new TextEncoder().encode(texto);
export const crc16 = (texto: string) => crcDe(utf8(texto));

/** Bytes en Latin-1; `null` si tiene letras que no caben. */
function latin1(texto: string): Uint8Array | null {
  const bytes = new Uint8Array(texto.length);
  for (let i = 0; i < texto.length; i += 1) {
    const c = texto.charCodeAt(i);
    if (c > 255) return null;
    bytes[i] = c;
  }
  return bytes;
}

const cierraCrc = (bytes: Uint8Array | null): bytes is Uint8Array =>
  bytes !== null &&
  bytes.length > 8 &&
  crcDe(bytes.slice(0, -4)) === String.fromCharCode(...bytes.slice(-4)).toUpperCase();

/**
 * Los bytes con los que se dibuja. Hay QR de pago con «ñ» o tildes en Latin-1: se reconocen porque
 * su CRC solo cuadra así, y deben volver a salir idénticos.
 */
export function bytesQr(texto: string): Uint8Array {
  const normal = utf8(texto);
  if (!texto.startsWith('000201') || cierraCrc(normal)) return normal;
  const antiguo = latin1(texto);
  return cierraCrc(antiguo) ? antiguo : normal;
}

/** Contenido leído como texto; `null` si no se podría volver a dibujar igual. */
export function textoDeBytes(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    const texto = Array.from(bytes, (b) => String.fromCharCode(b)).join('');
    const vuelta = bytesQr(texto);
    return vuelta.length === bytes.length && vuelta.every((b, i) => b === bytes[i]) ? texto : null;
  }
}

/** Campos TLV (id de 2 dígitos, largo de 2 dígitos, valor). `null` si algo no cuadra. */
function leerTlv(letras: string[]): Array<{ id: string; valor: string }> | null {
  const campos = [];
  let i = 0;
  while (i < letras.length) {
    const cabeza = letras.slice(i, i + 4).join('');
    if (!/^\d{4}$/.test(cabeza)) return null;
    const largo = Number(cabeza.slice(2));
    if (i + 4 + largo > letras.length) return null;
    campos.push({ id: cabeza.slice(0, 2), valor: letras.slice(i + 4, i + 4 + largo).join('') });
    i += 4 + largo;
  }
  return campos.at(-1)?.id === '63' ? campos : null;
}

function camposEmv(texto: string): Array<{ id: string; valor: string }> | null {
  const porLetras = leerTlv(Array.from(texto));
  if (porLetras) return porLetras;
  // Hay quien cuenta el largo en bytes: una «ñ» vale por dos.
  const enBytes = leerTlv(Array.from(utf8(texto), (b) => String.fromCharCode(b)));
  return (
    enBytes?.map(({ id, valor }) => ({
      id,
      valor: new TextDecoder().decode(Uint8Array.from(valor, (c) => c.charCodeAt(0))),
    })) ?? null
  );
}

export function analizarQr(texto: string): AnalisisQr {
  if (!texto.startsWith('000201')) return { tipo: 'otro', deUnSoloUso: false, crcValido: false };
  const campos = camposEmv(texto);
  if (!campos) return { tipo: 'emv', deUnSoloUso: false, crcValido: false };
  const de = (id: string) => campos.find((c) => c.id === id)?.valor;
  const monto = de('54');
  return {
    tipo: 'emv',
    nombre: de('59')?.trim() || undefined,
    ciudad: de('60')?.trim() || undefined,
    monto,
    deUnSoloUso: monto !== undefined || de('01') === '12',
    // El CRC es el último campo y cubre todo lo anterior, incluida su cabecera «6304».
    crcValido: campos.at(-1)!.valor.length === 4 && cierraCrc(bytesQr(texto)),
  };
}

/** Por qué no se puede usar este contenido; `null` si sirve. */
export function motivoRechazo(texto: string): string | null {
  if (!texto.trim()) return 'Ese QR está vacío.';
  if (texto.length > MAX_CONTENIDO_QR) {
    return 'Ese QR tiene demasiada información. Usa el QR de pago del negocio.';
  }
  // Los navegadores ignoran espacios y controles dentro del esquema.
  // eslint-disable-next-line no-control-regex
  if (/^(javascript|data|vbscript):/i.test(texto.replace(/[\u0000- ]/g, ''))) {
    return 'Ese QR no es de pago. No se puede usar.';
  }
  const a = analizarQr(texto);
  if (a.tipo !== 'emv') return null;
  if (!a.crcValido) return 'Ese QR se leyó incompleto. Prueba con otra imagen.';
  if (a.deUnSoloUso) {
    return 'Ese QR sirve para un solo pago (trae un valor fijo o es dinámico). Usa el QR fijo del negocio.';
  }
  return null;
}

/** «A nombre de: X · ciudad», si el QR lo dice. */
export function titularQr(a: AnalisisQr | null): string | null {
  if (!a?.nombre) return null;
  return `A nombre de: ${[a.nombre, a.ciudad].filter(Boolean).join(' · ')}`;
}

// ------------------------------------------------------------- lectura de la imagen

export const ERROR_IMAGEN = 'Ese archivo no es una imagen legible.';
export const ERROR_SIN_QR =
  'No se encontró un QR en la imagen. Prueba con una más nítida y derecha.';
export const ERROR_CODIGO = 'Ese QR usa un formato que Kuadra no puede copiar igual.';
export const ERROR_LECTOR =
  'No pudimos abrir el lector de QR. Revisa la señal e inténtalo de nuevo.';

const LADOS = [1600, 1000, 600];

/** Lee el contenido del QR de una imagen, sin enviarla a ninguna parte. */
export async function leerQr(archivo: Blob): Promise<string> {
  let imagen: ImageBitmap;
  try {
    imagen = await createImageBitmap(archivo);
  } catch {
    throw new Error(ERROR_IMAGEN);
  }
  try {
    const { jsQR } = await import('./lector-qr').catch(() => {
      throw new Error(ERROR_LECTOR);
    });
    const mayor = Math.max(imagen.width, imagen.height);
    if (!mayor) throw new Error(ERROR_IMAGEN);
    for (const lado of new Set(LADOS.map((l) => Math.min(l, mayor)))) {
      const ancho = Math.max(1, Math.round((imagen.width * lado) / mayor));
      const alto = Math.max(1, Math.round((imagen.height * lado) / mayor));
      const lienzo = document.createElement('canvas');
      lienzo.width = ancho;
      lienzo.height = alto;
      const ctx = lienzo.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error(ERROR_IMAGEN);
      // Fondo blanco: en un PNG transparente los módulos negros se perderían.
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, ancho, alto);
      ctx.drawImage(imagen, 0, 0, ancho, alto);
      const { data } = ctx.getImageData(0, 0, ancho, alto);
      const hallado = jsQR(data, ancho, alto, { inversionAttempts: 'attemptBoth' });
      if (!hallado?.binaryData.length) continue;
      // No se usa `data`: omite sin avisar los trozos que no están en UTF-8.
      const contenido = textoDeBytes(Uint8Array.from(hallado.binaryData));
      if (contenido === null) throw new Error(ERROR_CODIGO);
      return contenido;
    }
    throw new Error(ERROR_SIN_QR);
  } finally {
    imagen.close();
  }
}

// ------------------------------------------------------------- llaves

export function ayudaLlave(tipo: string): string {
  if (tipo === 'Nequi' || tipo === 'Daviplata') return 'El celular de 10 dígitos.';
  if (tipo.startsWith('Cuenta')) return 'Banco y número: «Bancolombia 123-456789-00».';
  if (tipo === 'Bre-B') return 'La llave tal como aparece en tu banco.';
  return 'Escribe la llave como la usa el cliente para pagar.';
}

export function validarLlave(
  tipo: string,
  texto: string,
  actuales: Llave[],
): { llave: Llave; error?: undefined } | { error: string; llave?: undefined } {
  if (actuales.length >= MAX_LLAVES) return { error: `Puedes tener hasta ${MAX_LLAVES} llaves.` };
  if (!(TIPOS_LLAVE as readonly string[]).includes(tipo)) return { error: 'Elige el tipo.' };
  let valor = texto.trim();
  if (tipo === 'Nequi' || tipo === 'Daviplata') {
    valor = valor.replace(/\s/g, '');
    if (!/^3\d{9}$/.test(valor)) {
      return { error: `Escribe el celular de ${tipo}: 10 dígitos que empiezan en 3.` };
    }
  }
  if (!valor) return { error: 'Escribe la llave.' };
  if (valor.length > 80) return { error: 'La llave puede tener hasta 80 caracteres.' };
  const igual = valor.toLowerCase();
  if (actuales.some((l) => l.tipo === tipo && l.valor.toLowerCase() === igual)) {
    return { error: 'Esa llave ya está en la lista.' };
  }
  return { llave: { tipo, valor } };
}

// ------------------------------------------------------------- guardar

export interface DatosPago {
  qr_contenido?: string;
  qr_url?: string;
  llaves: Llave[];
}

const texto = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

export function datosPago(c: OrgConfig): DatosPago {
  return {
    qr_contenido: texto(c.qr_contenido),
    qr_url: texto(c.qr_url),
    llaves: (c.llaves ?? []).filter((l) => l.valor).map(({ tipo, valor }) => ({ tipo, valor })),
  };
}

export const mismoQr = (a: DatosPago, b: DatosPago) =>
  a.qr_contenido === b.qr_contenido && a.qr_url === b.qr_url;
export const mismasLlaves = (a: DatosPago, b: DatosPago) =>
  JSON.stringify(a.llaves) === JSON.stringify(b.llaves);
export const mismoPago = (a: DatosPago, b: DatosPago) => mismoQr(a, b) && mismasLlaves(a, b);

/**
 * Pone sobre la configuración recién leída solo el QR y las llaves (lo vacío se quita).
 * `null` si otra persona los cambió mientras tanto: no se pisan.
 */
export function fusionarPago(
  antes: DatosPago,
  ahora: DatosPago,
  fresca: OrgConfig,
): OrgConfig | null {
  const actual = datosPago(fresca);
  if (!mismoPago(actual, antes) && !mismoPago(actual, ahora)) return null;
  const config: OrgConfig = { ...fresca };
  delete config.qr_contenido;
  delete config.qr_url;
  delete config.llaves;
  if (ahora.qr_contenido) config.qr_contenido = ahora.qr_contenido;
  if (ahora.qr_url) config.qr_url = ahora.qr_url;
  if (ahora.llaves.length > 0) config.llaves = ahora.llaves;
  return config;
}
