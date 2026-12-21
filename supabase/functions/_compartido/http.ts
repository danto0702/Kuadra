// Utilidades HTTP puras (Request/Response estandar, tambien disponibles en Node).
import type { Resultado } from './validacion.ts';

export function responder(
  estado: number,
  cuerpo: Record<string, unknown>,
  cabeceras: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...cabeceras,
    },
  });
}

export function error(
  estado: number,
  codigo: string,
  mensaje: string,
  cabeceras: Record<string, string> = {},
  extra: Record<string, unknown> = {},
): Response {
  return responder(estado, { error: codigo, mensaje, ...extra }, cabeceras);
}

/** Lee el cuerpo como objeto JSON (maximo 4 KB). Nunca registra el contenido (puede traer un PIN). */
export async function leerJson(req: Request, maxBytes = 4096): Promise<Resultado<unknown>> {
  let texto: string;
  try {
    texto = await req.text();
  } catch {
    return { ok: false, mensaje: 'No se pudo leer la solicitud.' };
  }
  if (texto.length > maxBytes) return { ok: false, mensaje: 'La solicitud es demasiado grande.' };
  try {
    return { ok: true, valor: JSON.parse(texto) as unknown };
  } catch {
    return { ok: false, mensaje: 'El cuerpo debe ser JSON valido.' };
  }
}
