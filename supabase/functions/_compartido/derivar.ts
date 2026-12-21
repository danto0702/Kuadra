// Derivacion de credenciales (contrato: docs/CONTRATO_API.md). Sin APIs de Deno: usa Web Crypto,
// disponible tambien en Node para las pruebas.

export const DOMINIO_CORREO = 'usuarios.kuadra.pascalia.lat';

const codificador = new TextEncoder();

function aBase64Url(bytes: Uint8Array): string {
  let binario = '';
  for (const b of bytes) binario += String.fromCharCode(b);
  return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function aHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Correo sintetico del perfil en Supabase Auth (dominio sin buzones; nunca se envia correo). */
export function correoSintetico(perfilId: string): string {
  return `u-${perfilId.toLowerCase()}@${DOMINIO_CORREO}`;
}

/** base64url(HMAC-SHA256(pepper, perfil_id + ":" + pin)), sin relleno. */
export async function derivarContrasena(
  pepper: string,
  perfilId: string,
  pin: string,
): Promise<string> {
  const clave = await crypto.subtle.importKey(
    'raw',
    codificador.encode(pepper),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const firma = await crypto.subtle.sign(
    'HMAC',
    clave,
    codificador.encode(`${perfilId.toLowerCase()}:${pin}`),
  );
  return aBase64Url(new Uint8Array(firma));
}

/** SHA-256 hexadecimal de (ip + pepper): el servidor no guarda IP en claro. */
export async function hashIp(ip: string, pepper: string): Promise<string> {
  const resumen = await crypto.subtle.digest('SHA-256', codificador.encode(ip + pepper));
  return aHex(new Uint8Array(resumen));
}

/** IP del cliente: cf-connecting-ip (la pone el borde, no el cliente), luego x-forwarded-for. */
export function ipDeCabeceras(h: { get(nombre: string): string | null }): string {
  const cf = h.get('cf-connecting-ip')?.trim();
  if (cf) return cf;
  const xff = h.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (xff) return xff;
  return h.get('x-real-ip')?.trim() || 'desconocida';
}
