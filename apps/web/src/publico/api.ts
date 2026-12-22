import { CLAVE_PUBLICABLE, CONTACTO, URL_SUPABASE } from './config';
import type { Contacto } from './config';

/** Fallo de la función `kuadra-registro`. `estado` 0 = sin conexión. */
export class ErrorRegistro extends Error {
  constructor(
    readonly estado: number,
    readonly codigo: string,
    mensaje: string,
  ) {
    super(mensaje);
    this.name = 'ErrorRegistro';
  }
}

export async function llamar(cuerpo: Record<string, unknown>): Promise<Record<string, unknown>> {
  let respuesta: Response;
  try {
    respuesta = await fetch(`${URL_SUPABASE}/functions/v1/kuadra-registro`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: CLAVE_PUBLICABLE,
        Authorization: `Bearer ${CLAVE_PUBLICABLE}`,
      },
      body: JSON.stringify(cuerpo),
    });
  } catch {
    throw new ErrorRegistro(0, 'sin_conexion', 'No hay conexión. Revisa tu internet.');
  }
  const datos = (await respuesta.json().catch(() => null)) as Record<string, unknown> | null;
  if (!respuesta.ok || !datos) {
    throw new ErrorRegistro(
      respuesta.status,
      typeof datos?.error === 'string' ? datos.error : 'interno',
      typeof datos?.mensaje === 'string' ? datos.mensaje : 'No pudimos completar la solicitud.',
    );
  }
  return datos;
}

export interface Plan {
  codigo: string;
  nombre: string;
  descripcion: string | null;
  rutas_incluidas: number;
  precio_mensual: number;
  precio_anual: number;
  precio_ruta_adicional: number | null;
  soporte_prioritario: boolean;
  ayuda_inicial: boolean;
  recomendado: boolean;
}

const entero = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;

function esPlan(x: unknown): x is Plan {
  const p = x as Partial<Plan> | null;
  return (
    !!p &&
    typeof p.codigo === 'string' &&
    typeof p.nombre === 'string' &&
    entero(p.rutas_incluidas) &&
    entero(p.precio_mensual) &&
    entero(p.precio_anual) &&
    (p.precio_ruta_adicional === null || entero(p.precio_ruta_adicional))
  );
}

/** Planes vigentes. Si la respuesta no trae planes válidos es un error: no se inventan precios. */
export async function pedirPlanes(): Promise<{ planes: Plan[]; contacto: Contacto }> {
  const datos = await llamar({ accion: 'planes' });
  const planes = Array.isArray(datos.planes) ? datos.planes.filter(esPlan) : [];
  if (planes.length === 0) throw new ErrorRegistro(500, 'sin_planes', 'No hay planes disponibles.');
  const c = (datos.contacto ?? {}) as Partial<Record<keyof Contacto, unknown>>;
  const texto = (x: unknown, defecto: string) =>
    typeof x === 'string' && x.trim() ? x.trim() : defecto;
  return {
    planes,
    contacto: {
      correo: texto(c.correo, CONTACTO.correo),
      whatsapp: texto(c.whatsapp, CONTACTO.whatsapp),
    },
  };
}

/** Lo que se ahorra pagando el año frente a doce mensualidades (nunca negativo). */
export function ahorroAnual(plan: Pick<Plan, 'precio_mensual' | 'precio_anual'>): number {
  return Math.max(0, plan.precio_mensual * 12 - plan.precio_anual);
}
