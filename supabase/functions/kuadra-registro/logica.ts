// Logica pura de kuadra-registro (sin APIs de Deno): las dependencias se inyectan desde index.ts.
// Nunca se registran correos, tokens ni contrasenas.
import { evaluarCors } from '../_compartido/cors.ts';
import { hashIp, ipDeCabeceras } from '../_compartido/derivar.ts';
import { error, leerJson, responder } from '../_compartido/http.ts';
import { esObjeto, esUuid, normalizarUsuario, RE_TELEFONO } from '../_compartido/validacion.ts';

export type AccionLimitada = 'solicitar' | 'consultar' | 'activar' | 'cambiar_clave';

/** Resultado de una RPC: si falla, `codigo` es el SQLSTATE. */
export type Rpc<T> = { ok: true; valor: T } | { ok: false; codigo: string };

export type Solicitud = {
  persona: string;
  empresa: string;
  correo: string;
  telefono: string;
  rutas: number | null;
  plan: string | null;
  autoriza_datos: true;
  mayor_edad: true;
  politica_version: string;
};

export type Invitacion = {
  empresa: string;
  persona: string;
  correo: string;
  cuenta_existente: boolean;
  cuenta_confirmada: boolean;
};

export type DepsRegistro = {
  pepper: string;
  origenes: string[];
  /** true si la IP ya supero el limite de esa accion (si no, registra el intento). */
  limitar(accion: AccionLimitada, ipHash: string): Promise<boolean>;
  planes(): Promise<Record<string, unknown>>;
  solicitar(solicitud: Solicitud, ipHash: string): Promise<void>;
  usuarioDeJwt(jwt: string): Promise<{ id: string } | null>;
  enlaceActivacion(
    actor: string,
    solicitudId: string,
    tokenHash: string,
  ): Promise<Rpc<{ vence: string; correo: string }>>;
  consultar(tokenHash: string): Promise<Invitacion | null>;
  crearCuenta(
    correo: string,
    contrasena: string,
  ): Promise<{ ok: true; id: string } | { ok: false; existe: boolean }>;
  borrarCuenta(id: string): Promise<void>;
  activar(
    tokenHash: string,
    uid: string,
    usuario: string,
    persona: string,
    versionTerminos: string,
  ): Promise<Rpc<string>>;
  /** Perfil del administrador que creo la empresa. */
  destinoClave(actor: string, orgId: string): Promise<Rpc<string>>;
  /** `exclusiva`: la cuenta la creo Kuadra (app_metadata.kuadra). */
  cuenta(id: string): Promise<{ correo: string; exclusiva: boolean } | null>;
  enlaceClave(actor: string, orgId: string, tokenHash: string): Promise<Rpc<string>>;
  /** Marca el enlace como usado y devuelve el perfil; null si no sirve. */
  consumirClave(tokenHash: string): Promise<string | null>;
  liberarClave(tokenHash: string): Promise<void>;
  cambiarContrasena(id: string, contrasena: string): Promise<boolean>;
  cerrarSesiones(correo: string, contrasena: string): Promise<boolean>;
};

const RE_CORREO = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
const RE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** 32 bytes aleatorios en base64url (43 caracteres). */
export function generarToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** SHA-256 hexadecimal; igual a kuadra.hash_token en la base de datos. */
export async function hashToken(token: string): Promise<string> {
  const resumen = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(resumen), (b) => b.toString(16).padStart(2, '0')).join('');
}

function texto(x: unknown, max: number): string | null {
  if (typeof x !== 'string') return null;
  const t = x.trim();
  return t.length > 0 && t.length <= max ? t : null;
}

/** Minimo 10 caracteres; maximo 72 bytes (limite de bcrypt en Auth). */
function esContrasena(x: unknown): x is string {
  return typeof x === 'string' && x.length >= 10 && new TextEncoder().encode(x).length <= 72;
}

function soloClaves(o: Record<string, unknown>, claves: string[]): boolean {
  return Object.keys(o).every((k) => k === 'accion' || claves.includes(k));
}

export function parsearSolicitud(o: Record<string, unknown>): Solicitud | null {
  const claves = [
    'persona',
    'empresa',
    'correo',
    'telefono',
    'rutas',
    'plan',
    'autoriza_datos',
    'mayor_edad',
    'politica_version',
    'sitio',
  ];
  const persona = texto(o.persona, 120);
  const empresa = texto(o.empresa, 120);
  const correo = texto(o.correo, 254)?.toLowerCase() ?? null;
  const telefono = texto(o.telefono, 20);
  const version = texto(o.politica_version, 40);
  const rutas = o.rutas ?? null;
  const plan = o.plan ?? null;
  if (!soloClaves(o, claves) || !persona || !empresa || !version) return null;
  if (!correo || !RE_CORREO.test(correo) || !telefono || !RE_TELEFONO.test(telefono)) return null;
  if (rutas !== null && !(Number.isInteger(rutas) && Number(rutas) >= 1 && Number(rutas) <= 10000))
    return null;
  if (plan !== null && (typeof plan !== 'string' || plan.length > 30)) return null;
  if (o.autoriza_datos !== true || o.mayor_edad !== true) return null;
  return {
    persona,
    empresa,
    correo,
    telefono,
    rutas: rutas === null ? null : Number(rutas),
    plan,
    autoriza_datos: true,
    mayor_edad: true,
    politica_version: version,
  };
}

type Cabeceras = Record<string, string>;

export async function manejarRegistro(req: Request, deps: DepsRegistro): Promise<Response> {
  const cors = evaluarCors(req.headers.get('origin'), deps.origenes);
  const ch = cors.cabeceras;
  if (!cors.permitido) return error(403, 'origen_no_permitido', 'Origen no permitido.', ch);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: ch });
  if (req.method !== 'POST')
    return error(405, 'metodo_no_permitido', 'Use POST.', { ...ch, Allow: 'POST, OPTIONS' });

  const cuerpo = await leerJson(req);
  if (!cuerpo.ok) return error(400, 'solicitud_invalida', cuerpo.mensaje, ch);
  if (!esObjeto(cuerpo.valor)) return invalida(ch);
  const o = cuerpo.valor;

  try {
    switch (o.accion) {
      case 'planes':
        return responder(200, await deps.planes(), ch);
      case 'solicitar':
        return await solicitar(req, deps, o, ch);
      case 'enlace':
        return await enlace(req, deps, o, ch);
      case 'consultar':
        return await consultar(req, deps, o, ch);
      case 'activar':
        return await activar(req, deps, o, ch);
      case 'enlace_clave':
        return await enlaceClave(req, deps, o, ch);
      case 'cambiar_clave':
        return await cambiarClave(req, deps, o, ch);
      default:
        return invalida(ch);
    }
  } catch {
    return error(500, 'interno', 'Error interno.', ch);
  }
}

function invalida(ch: Cabeceras, mensaje = 'Solicitud no valida.'): Response {
  return error(400, 'solicitud_invalida', mensaje, ch);
}

function enlaceNoValido(ch: Cabeceras): Response {
  return error(410, 'enlace_no_valido', 'El enlace no es válido o ya venció.', ch);
}

async function limitado(
  req: Request,
  deps: DepsRegistro,
  accion: AccionLimitada,
  ch: Cabeceras,
): Promise<{ ipHash: string; respuesta: Response | null }> {
  const ipHash = await hashIp(ipDeCabeceras(req.headers), deps.pepper);
  const respuesta = (await deps.limitar(accion, ipHash))
    ? error(429, 'demasiados_intentos', 'Demasiados intentos. Intenta más tarde.', {
        ...ch,
        'Retry-After': accion === 'solicitar' ? '86400' : '600',
      })
    : null;
  return { ipHash, respuesta };
}

async function actorDe(req: Request, deps: DepsRegistro): Promise<string | null> {
  const jwt = /^Bearer (.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  return jwt ? ((await deps.usuarioDeJwt(jwt))?.id ?? null) : null;
}

function sinSesion(ch: Cabeceras): Response {
  return error(401, 'no_autenticado', 'Inicia sesión.', ch);
}

function falloPlataforma(codigo: string, ch: Cabeceras): Response {
  if (codigo === '42501') return error(403, 'prohibido', 'No tienes permiso para esta accion.', ch);
  if (codigo === '55000')
    return error(409, 'no_aplica', 'La solicitud o la empresa no admite esta acción.', ch);
  return error(500, 'interno', 'Error interno.', ch);
}

async function solicitar(
  req: Request,
  deps: DepsRegistro,
  o: Record<string, unknown>,
  ch: Cabeceras,
): Promise<Response> {
  // Trampa para robots: responde igual y no guarda.
  if (o.sitio !== undefined && o.sitio !== null && o.sitio !== '')
    return responder(200, { ok: true }, ch);
  const datos = parsearSolicitud(o);
  if (!datos) return invalida(ch, 'Revisa los datos del formulario.');
  const { ipHash, respuesta } = await limitado(req, deps, 'solicitar', ch);
  if (respuesta) return respuesta;
  await deps.solicitar(datos, ipHash);
  return responder(200, { ok: true }, ch);
}

async function enlace(
  req: Request,
  deps: DepsRegistro,
  o: Record<string, unknown>,
  ch: Cabeceras,
): Promise<Response> {
  const actor = await actorDe(req, deps);
  if (!actor) return sinSesion(ch);
  if (!soloClaves(o, ['solicitud_id']) || !esUuid(o.solicitud_id)) return invalida(ch);
  const token = generarToken();
  const r = await deps.enlaceActivacion(actor, o.solicitud_id, await hashToken(token));
  if (!r.ok) return falloPlataforma(r.codigo, ch);
  return responder(200, { token, vence: r.valor.vence, correo: r.valor.correo }, ch);
}

async function consultar(
  req: Request,
  deps: DepsRegistro,
  o: Record<string, unknown>,
  ch: Cabeceras,
): Promise<Response> {
  const { respuesta } = await limitado(req, deps, 'consultar', ch);
  if (respuesta) return respuesta;
  if (typeof o.token !== 'string' || !RE_TOKEN.test(o.token)) return enlaceNoValido(ch);
  const inv = await deps.consultar(await hashToken(o.token));
  if (!inv) return enlaceNoValido(ch);
  return responder(
    200,
    {
      empresa: inv.empresa,
      persona: inv.persona,
      correo: inv.correo,
      cuenta_existente: inv.cuenta_existente,
      cuenta_confirmada: inv.cuenta_confirmada,
    },
    ch,
  );
}

function cuentaExistente(ch: Cabeceras): Response {
  return error(409, 'cuenta_existente', 'Ese correo ya tiene cuenta. Entra con tu contraseña.', ch);
}

async function activar(
  req: Request,
  deps: DepsRegistro,
  o: Record<string, unknown>,
  ch: Cabeceras,
): Promise<Response> {
  const { respuesta } = await limitado(req, deps, 'activar', ch);
  if (respuesta) return respuesta;
  const claves = ['token', 'contrasena', 'usuario', 'persona', 'version_terminos', 'acepta'];
  const usuario = normalizarUsuario(o.usuario);
  const persona = texto(o.persona, 120);
  const version = texto(o.version_terminos, 40);
  if (!soloClaves(o, claves) || !usuario || !persona || !version)
    return invalida(ch, 'Revisa el usuario y el nombre.');
  if (o.acepta !== true) return invalida(ch, 'Debes aceptar los términos.');
  if (!esContrasena(o.contrasena))
    return invalida(ch, 'La contraseña debe tener entre 10 y 72 caracteres.');
  if (typeof o.token !== 'string' || !RE_TOKEN.test(o.token)) return enlaceNoValido(ch);

  const tokenHash = await hashToken(o.token);
  const inv = await deps.consultar(tokenHash);
  if (!inv) return enlaceNoValido(ch);
  if (inv.cuenta_existente) return cuentaExistente(ch);

  const cuenta = await deps.crearCuenta(inv.correo, o.contrasena);
  if (!cuenta.ok)
    return cuenta.existe
      ? cuentaExistente(ch)
      : error(502, 'no_disponible', 'No se pudo crear la cuenta. Intenta de nuevo.', ch);

  // A partir de aqui, si algo falla se borra SOLO la cuenta recien creada en esta peticion.
  let r: Rpc<string>;
  try {
    r = await deps.activar(tokenHash, cuenta.id, usuario, persona, version);
  } catch (e) {
    await deps.borrarCuenta(cuenta.id);
    throw e;
  }
  if (r.ok) return responder(200, { ok: true, correo: inv.correo }, ch);
  await deps.borrarCuenta(cuenta.id);
  if (r.codigo === 'P0002') return enlaceNoValido(ch);
  if (r.codigo === '23505') return error(409, 'usuario_ocupado', 'Ese usuario ya está en uso.', ch);
  if (r.codigo === '22023') return invalida(ch, 'Revisa los datos.');
  return error(500, 'interno', 'Error interno.', ch);
}

function cuentaCompartida(ch: Cabeceras): Response {
  return error(
    409,
    'cuenta_compartida',
    'La cuenta no es exclusiva de Kuadra: la contraseña no se puede cambiar desde aquí.',
    ch,
  );
}

async function enlaceClave(
  req: Request,
  deps: DepsRegistro,
  o: Record<string, unknown>,
  ch: Cabeceras,
): Promise<Response> {
  const actor = await actorDe(req, deps);
  if (!actor) return sinSesion(ch);
  if (!soloClaves(o, ['org_id']) || !esUuid(o.org_id)) return invalida(ch);
  const destino = await deps.destinoClave(actor, o.org_id);
  if (!destino.ok) return falloPlataforma(destino.codigo, ch);
  const cuenta = await deps.cuenta(destino.valor);
  if (!cuenta?.exclusiva) return cuentaCompartida(ch);
  const token = generarToken();
  const r = await deps.enlaceClave(actor, o.org_id, await hashToken(token));
  if (!r.ok) return falloPlataforma(r.codigo, ch);
  return responder(200, { token, vence: r.valor, correo: cuenta.correo }, ch);
}

async function cambiarClave(
  req: Request,
  deps: DepsRegistro,
  o: Record<string, unknown>,
  ch: Cabeceras,
): Promise<Response> {
  const { respuesta } = await limitado(req, deps, 'cambiar_clave', ch);
  if (respuesta) return respuesta;
  if (!soloClaves(o, ['token', 'contrasena'])) return invalida(ch);
  if (!esContrasena(o.contrasena))
    return invalida(ch, 'La contraseña debe tener entre 10 y 72 caracteres.');
  if (typeof o.token !== 'string' || !RE_TOKEN.test(o.token)) return enlaceNoValido(ch);
  const tokenHash = await hashToken(o.token);
  const perfilId = await deps.consumirClave(tokenHash);
  if (!perfilId) return enlaceNoValido(ch);
  const cuenta = await deps.cuenta(perfilId);
  if (!cuenta?.exclusiva) return cuentaCompartida(ch);
  if (!(await deps.cambiarContrasena(perfilId, o.contrasena))) {
    await deps.liberarClave(tokenHash);
    return error(502, 'no_disponible', 'No se pudo cambiar la contraseña. Intenta de nuevo.', ch);
  }
  const cerradas = await deps.cerrarSesiones(cuenta.correo, o.contrasena);
  return responder(200, cerradas ? { ok: true } : { ok: true, sesiones_cerradas: false }, ch);
}
