// Logica pura de kuadra-acceso (sin APIs de Deno): las dependencias se inyectan desde index.ts.
import { evaluarCors } from '../_compartido/cors.ts';
import {
  derivarContrasena,
  correoSintetico,
  hashIp,
  ipDeCabeceras,
} from '../_compartido/derivar.ts';
import { error, leerJson, responder } from '../_compartido/http.ts';
import { parsearAcceso } from '../_compartido/validacion.ts';

export type Preparacion = {
  perfilId: string | null;
  bloqueadoHasta: string | null;
  limitadoIp: boolean;
};

export type Sesion = { access_token: string; refresh_token: string; expires_at: number };

export type ResultadoSesion =
  { ok: true; sesion: Sesion } | { ok: false; transitorio: boolean; desactivada?: boolean };

export const MENSAJE_DESACTIVADA = 'Tu cuenta está desactivada. Habla con el administrador.';

export type DepsAcceso = {
  pepper: string;
  origenes: string[];
  preparar(usuario: string, ipHash: string): Promise<Preparacion>;
  registrar(usuario: string, ipHash: string, exito: boolean): Promise<void>;
  iniciarSesion(correo: string, contrasena: string): Promise<ResultadoSesion>;
  perfil(id: string): Promise<{ id: string; usuario: string; nombre: string } | null>;
  /** true si la persona tiene al menos una membresia activa en una organizacion activa. */
  tieneMembresiaActiva(id: string): Promise<boolean>;
};

export async function manejarAcceso(req: Request, deps: DepsAcceso): Promise<Response> {
  const cors = evaluarCors(req.headers.get('origin'), deps.origenes);
  if (!cors.permitido)
    return error(403, 'origen_no_permitido', 'Origen no permitido.', cors.cabeceras);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors.cabeceras });
  if (req.method !== 'POST')
    return error(405, 'metodo_no_permitido', 'Use POST.', {
      ...cors.cabeceras,
      Allow: 'POST, OPTIONS',
    });

  const cuerpo = await leerJson(req);
  if (!cuerpo.ok) return error(400, 'solicitud_invalida', cuerpo.mensaje, cors.cabeceras);
  const entrada = parsearAcceso(cuerpo.valor);
  if (!entrada.ok) return error(400, 'solicitud_invalida', entrada.mensaje, cors.cabeceras);
  const { usuario, pin } = entrada.valor;

  try {
    const ipHash = await hashIp(ipDeCabeceras(req.headers), deps.pepper);
    const prep = await deps.preparar(usuario, ipHash);

    if (prep.limitadoIp)
      return error(429, 'demasiados_intentos', 'Demasiados intentos. Espera unos minutos.', {
        ...cors.cabeceras,
        'Retry-After': '600',
      });
    if (prep.bloqueadoHasta !== null) return bloqueado(prep.bloqueadoHasta, cors.cabeceras);

    if (prep.perfilId === null) {
      // Usuario inexistente: se hace un intento equivalente contra Auth (mismo costo de red) y se
      // registra el fallo, para que la respuesta no revele si el usuario existe.
      const falso = crypto.randomUUID();
      await deps.iniciarSesion(
        correoSintetico(falso),
        await derivarContrasena(deps.pepper, falso, pin),
      );
      await deps.registrar(usuario, ipHash, false);
      return credenciales(cors.cabeceras);
    }

    const resultado = await deps.iniciarSesion(
      correoSintetico(prep.perfilId),
      await derivarContrasena(deps.pepper, prep.perfilId, pin),
    );
    if (!resultado.ok) {
      // Usuario suspendido en Auth: no es un fallo de PIN ni una caida del servicio.
      if (resultado.desactivada) return desactivada(cors.cabeceras);
      if (resultado.transitorio)
        return error(
          503,
          'no_disponible',
          'Servicio no disponible. Intenta de nuevo.',
          cors.cabeceras,
        );
      await deps.registrar(usuario, ipHash, false);
      // Si este fallo provoco el bloqueo, se informa de una vez.
      const despues = await deps.preparar(usuario, ipHash);
      if (despues.bloqueadoHasta !== null) return bloqueado(despues.bloqueadoHasta, cors.cabeceras);
      return credenciales(cors.cabeceras);
    }

    await deps.registrar(usuario, ipHash, true);
    // Solo se revela tras un PIN correcto. No se entregan tokens.
    if (!(await deps.tieneMembresiaActiva(prep.perfilId))) return desactivada(cors.cabeceras);
    const perfil = await deps.perfil(prep.perfilId);
    if (perfil === null) return error(500, 'interno', 'Error interno.', cors.cabeceras);
    return responder(
      200,
      {
        access_token: resultado.sesion.access_token,
        refresh_token: resultado.sesion.refresh_token,
        expires_at: resultado.sesion.expires_at,
        perfil: { id: perfil.id, usuario: perfil.usuario, nombre: perfil.nombre },
      },
      cors.cabeceras,
    );
  } catch {
    return error(500, 'interno', 'Error interno.', cors.cabeceras);
  }
}

function desactivada(cabeceras: Record<string, string>): Response {
  return error(403, 'cuenta_desactivada', MENSAJE_DESACTIVADA, cabeceras);
}

function credenciales(cabeceras: Record<string, string>): Response {
  return error(401, 'credenciales', 'Usuario o PIN incorrectos.', cabeceras);
}

function bloqueado(hasta: string, cabeceras: Record<string, string>): Response {
  return error(
    423,
    'bloqueado',
    'Acceso bloqueado temporalmente por intentos fallidos.',
    cabeceras,
    { hasta: new Date(hasta).toISOString() },
  );
}
