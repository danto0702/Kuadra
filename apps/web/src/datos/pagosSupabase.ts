import { ErrorApi } from './api';
import type { ApiPagos, EstadoEnLinea, PagoCreado } from './pagosEnLinea';

/** Cliente de la función `kuadra-pagos`. `token` es el de la sesión de la persona. */
export function pagosSupabase(
  url: string,
  clave: string,
  token: () => Promise<string | undefined>,
): ApiPagos {
  async function llamar<T>(cuerpo: Record<string, unknown>, conSesion: boolean): Promise<T> {
    const acceso = conSesion ? await token() : undefined;
    if (conSesion && !acceso) throw new ErrorApi(401, 'Tu sesión venció');
    let respuesta: Response;
    try {
      respuesta = await fetch(`${url}/functions/v1/kuadra-pagos`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: clave,
          Authorization: `Bearer ${acceso ?? clave}`,
        },
        body: JSON.stringify(cuerpo),
      });
    } catch {
      throw new ErrorApi(0, 'Sin conexión');
    }
    const datos = (await respuesta.json().catch(() => null)) as Record<string, unknown> | null;
    if (!respuesta.ok || !datos) {
      throw new ErrorApi(
        respuesta.ok ? 502 : respuesta.status,
        String(datos?.mensaje ?? 'No pudimos completar la solicitud.'),
        String(datos?.error ?? ''),
      );
    }
    return datos as T;
  }

  return {
    async disponible() {
      const d = await llamar<{ disponible?: unknown; pruebas?: unknown }>(
        { accion: 'disponible' },
        false,
      );
      return { disponible: d.disponible === true, pruebas: d.pruebas === true };
    },
    crear: (datos) => llamar<PagoCreado>({ accion: 'crear', ...datos }, true),
    verificar: (datos) =>
      llamar<{ estado: EstadoEnLinea }>({ accion: 'verificar', ...datos }, true),
  };
}
