// CORS por lista blanca de origenes. Sin APIs de Deno.

export const ORIGENES_POR_DEFECTO = ['http://localhost:5173', 'http://localhost:4173'];

/** Lee KUADRA_ORIGENES (lista separada por comas). Sin valor: solo los de desarrollo local. */
export function origenesPermitidos(valor: string | undefined | null): string[] {
  const lista = (valor ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => o.length > 0 && o !== '*');
  return lista.length > 0 ? lista : [...ORIGENES_POR_DEFECTO];
}

export type ResultadoCors = {
  /** false si la peticion trae un Origin que no esta en la lista. */
  permitido: boolean;
  cabeceras: Record<string, string>;
};

export function evaluarCors(origen: string | null, permitidos: string[]): ResultadoCors {
  const base: Record<string, string> = { Vary: 'Origin' };
  if (origen === null) return { permitido: true, cabeceras: base }; // app nativa / servidor a servidor
  if (!permitidos.includes(origen)) return { permitido: false, cabeceras: base };
  return {
    permitido: true,
    cabeceras: {
      ...base,
      'Access-Control-Allow-Origin': origen,
      'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Max-Age': '86400',
    },
  };
}
