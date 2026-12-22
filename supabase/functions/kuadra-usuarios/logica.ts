// Logica pura de kuadra-usuarios (sin APIs de Deno): las dependencias se inyectan desde index.ts.
import { evaluarCors } from '../_compartido/cors.ts';
import {
  correoSintetico,
  derivarContrasena,
  hashIp,
  ipDeCabeceras,
} from '../_compartido/derivar.ts';
import { error, leerJson, responder } from '../_compartido/http.ts';
import { parsearUsuarios, type Rol } from '../_compartido/validacion.ts';

export type ResultadoInsercion = 'ok' | 'duplicado' | 'suscripcion_vencida' | 'error';

export type DepsUsuarios = {
  pepper: string;
  origenes: string[];
  /** Valida el JWT con Auth (getUser). null si es invalido o expiro. */
  usuarioDeJwt(jwt: string): Promise<{ id: string } | null>;
  /** Membresia del perfil en la organizacion (cualquier rol); null si no es miembro. */
  membresia(orgId: string, perfilId: string): Promise<{ rol: Rol; activo: boolean } | null>;
  /** true si la suscripcion de la organizacion esta vencida (solo lectura). */
  soloLectura(orgId: string): Promise<boolean>;
  perfilPorUsuario(usuario: string): Promise<{ id: string } | null>;
  perfilPorId(id: string): Promise<{ id: string; usuario: string } | null>;
  crearAuth(correo: string, contrasena: string): Promise<{ id: string } | null>;
  actualizarAuth(id: string, cambios: { correo?: string; contrasena?: string }): Promise<boolean>;
  borrarAuth(id: string): Promise<void>;
  insertarPerfil(p: {
    id: string;
    usuario: string;
    nombre: string;
    telefono: string | null;
  }): Promise<ResultadoInsercion>;
  borrarPerfil(id: string): Promise<void>;
  insertarMembresia(orgId: string, perfilId: string, rol: Rol): Promise<ResultadoInsercion>;
  auditar(
    orgId: string,
    actor: string,
    accion: string,
    filaId: string,
    datos: Record<string, unknown>,
  ): Promise<void>;
  reiniciarBloqueo(perfilId: string): Promise<void>;
  marcarSesionesRevocadas(perfilId: string): Promise<void>;
  /** Revoca todos los refresh tokens del usuario. true si se logro. */
  revocarSesiones(perfilId: string, correo: string): Promise<boolean>;
  // Verificacion del PIN propio (comparte contador de intentos con kuadra-acceso)
  preparar(
    usuario: string,
    ipHash: string,
  ): Promise<{ bloqueadoHasta: string | null; limitadoIp: boolean }>;
  registrar(usuario: string, ipHash: string, exito: boolean): Promise<void>;
  verificarCredenciales(
    correo: string,
    contrasena: string,
  ): Promise<'ok' | 'invalido' | 'transitorio'>;
};

export async function manejarUsuarios(req: Request, deps: DepsUsuarios): Promise<Response> {
  const cors = evaluarCors(req.headers.get('origin'), deps.origenes);
  const ch = cors.cabeceras;
  if (!cors.permitido) return error(403, 'origen_no_permitido', 'Origen no permitido.', ch);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: ch });
  if (req.method !== 'POST')
    return error(405, 'metodo_no_permitido', 'Use POST.', { ...ch, Allow: 'POST, OPTIONS' });

  const auth = /^Bearer ([A-Za-z0-9._-]+)$/.exec(req.headers.get('authorization') ?? '');
  if (!auth || !auth[1]) return error(401, 'no_autenticado', 'Se requiere iniciar sesion.', ch);

  const cuerpo = await leerJson(req);
  if (!cuerpo.ok) return error(400, 'solicitud_invalida', cuerpo.mensaje, ch);
  const entrada = parsearUsuarios(cuerpo.valor);
  if (!entrada.ok) return error(400, 'solicitud_invalida', entrada.mensaje, ch);
  const accion = entrada.valor;

  try {
    const yo = await deps.usuarioDeJwt(auth[1]);
    if (!yo) return error(401, 'no_autenticado', 'La sesion no es valida o expiro.', ch);

    if (accion.accion === 'cambiar_pin_propio') {
      return await cambiarPinPropio(req, deps, yo.id, accion.pin_actual, accion.pin, ch);
    }

    const m = await deps.membresia(accion.org_id, yo.id);
    if (!m || !m.activo || m.rol !== 'admin')
      return error(403, 'prohibido', 'No tienes permiso para esta accion.', ch);

    if (accion.accion === 'crear') {
      const creado = await crear(deps, yo.id, accion, ch);
      if (creado instanceof Response) return creado;
      // `existente`: la cuenta ya estaba (su PIN y su nombre no cambian); no se revela nada mas.
      return responder(200, { perfil_id: creado.perfilId, existente: creado.existente }, ch);
    }

    // cambiar_pin / cerrar_sesiones sobre otro miembro de la organizacion
    const objetivo = await deps.membresia(accion.org_id, accion.perfil_id);
    if (!objetivo)
      return error(404, 'no_encontrado', 'La persona no es miembro de la organizacion.', ch);
    if (objetivo.rol === 'admin' && accion.perfil_id !== yo.id)
      return error(403, 'prohibido', 'No puedes modificar a otro administrador.', ch);
    if (accion.accion === 'cambiar_pin' && accion.perfil_id === yo.id)
      return error(400, 'solicitud_invalida', 'Para cambiar tu propio PIN indica pin_actual.', ch);

    if (accion.accion === 'cambiar_pin') {
      const ok = await deps.actualizarAuth(accion.perfil_id, {
        contrasena: await derivarContrasena(deps.pepper, accion.perfil_id, accion.pin),
      });
      if (!ok) return error(502, 'no_disponible', 'No se pudo cambiar el PIN.', ch);
      await deps.reiniciarBloqueo(accion.perfil_id);
      await deps.auditar(accion.org_id, yo.id, 'cambiar_pin', accion.perfil_id, {});
      return responder(200, { ok: true }, ch);
    }

    // cerrar_sesiones: primero la marca (la app borra datos locales), luego los refresh tokens.
    await deps.marcarSesionesRevocadas(accion.perfil_id);
    const revocado = await deps.revocarSesiones(
      accion.perfil_id,
      correoSintetico(accion.perfil_id),
    );
    await deps.auditar(accion.org_id, yo.id, 'cerrar_sesiones', accion.perfil_id, { revocado });
    if (!revocado)
      return error(
        502,
        'revocacion_parcial',
        'Se marco la revocacion pero no se pudieron cerrar las sesiones en el servidor.',
        ch,
      );
    return responder(200, { ok: true }, ch);
  } catch {
    return error(500, 'interno', 'Error interno.', ch);
  }
}

type Creado = { perfilId: string; existente: boolean };

async function crear(
  deps: DepsUsuarios,
  actor: string,
  a: {
    org_id: string;
    usuario: string;
    nombre: string;
    telefono: string | null;
    rol: Rol;
    pin: string;
  },
  ch: Record<string, string>,
): Promise<Creado | Response> {
  // Antes de tocar Auth; la base de datos lo vuelve a exigir al insertar la membresia (KU402).
  if (await deps.soloLectura(a.org_id)) return suscripcionVencida(ch);
  let perfilId: string;
  const existente = await deps.perfilPorUsuario(a.usuario);
  if (existente) {
    perfilId = existente.id;
    if (await deps.membresia(a.org_id, perfilId))
      return error(409, 'ya_miembro', 'La persona ya es miembro de la organizacion.', ch);
  } else {
    // El correo depende del id que asigna Auth: se crea con un correo temporal y se corrige.
    const temporal = crypto.randomUUID();
    const creado = await deps.crearAuth(
      `pendiente-${temporal}@usuarios.kuadra.pascalia.lat`,
      await derivarContrasena(deps.pepper, temporal, a.pin),
    );
    if (!creado) return error(502, 'no_disponible', 'No se pudo crear el usuario.', ch);
    perfilId = creado.id;
    const listo = await deps.actualizarAuth(perfilId, {
      correo: correoSintetico(perfilId),
      contrasena: await derivarContrasena(deps.pepper, perfilId, a.pin),
    });
    if (!listo) {
      await deps.borrarAuth(perfilId);
      return error(502, 'no_disponible', 'No se pudo crear el usuario.', ch);
    }
    const ins = await deps.insertarPerfil({
      id: perfilId,
      usuario: a.usuario,
      nombre: a.nombre,
      telefono: a.telefono,
    });
    if (ins !== 'ok') {
      await deps.borrarAuth(perfilId);
      if (ins === 'duplicado') {
        // Carrera: alguien creo el mismo usuario a la vez; se reutiliza el existente.
        const otro = await deps.perfilPorUsuario(a.usuario);
        if (!otro) return error(500, 'interno', 'Error interno.', ch);
        perfilId = otro.id;
        if (await deps.membresia(a.org_id, perfilId))
          return error(409, 'ya_miembro', 'La persona ya es miembro de la organizacion.', ch);
        return await agregarMembresia(deps, actor, a, perfilId, false, ch);
      }
      return error(500, 'interno', 'Error interno.', ch);
    }
    return await agregarMembresia(deps, actor, a, perfilId, true, ch);
  }
  return await agregarMembresia(deps, actor, a, perfilId, false, ch);
}

function suscripcionVencida(ch: Record<string, string>): Response {
  return error(
    402,
    'suscripcion_vencida',
    'La suscripción venció: renueva el plan en "Mi plan" para agregar personas.',
    ch,
  );
}

async function agregarMembresia(
  deps: DepsUsuarios,
  actor: string,
  a: { org_id: string; rol: Rol },
  perfilId: string,
  nuevo: boolean,
  ch: Record<string, string>,
): Promise<Creado | Response> {
  const res = await deps.insertarMembresia(a.org_id, perfilId, a.rol);
  if (res !== 'ok') {
    if (nuevo) {
      await deps.borrarPerfil(perfilId);
      await deps.borrarAuth(perfilId);
    }
    if (res === 'suscripcion_vencida') return suscripcionVencida(ch);
    if (res === 'duplicado')
      return error(409, 'ya_miembro', 'La persona ya es miembro de la organizacion.', ch);
    return error(500, 'interno', 'Error interno.', ch);
  }
  await deps.auditar(a.org_id, actor, 'crear_usuario', perfilId, {
    rol: a.rol,
    perfil_nuevo: nuevo,
  });
  return { perfilId, existente: !nuevo };
}

async function cambiarPinPropio(
  req: Request,
  deps: DepsUsuarios,
  yoId: string,
  pinActual: string,
  pinNuevo: string,
  ch: Record<string, string>,
): Promise<Response> {
  const perfil = await deps.perfilPorId(yoId);
  if (!perfil) return error(403, 'prohibido', 'No tienes permiso para esta accion.', ch);
  const ipHash = await hashIp(ipDeCabeceras(req.headers), deps.pepper);
  const prep = await deps.preparar(perfil.usuario, ipHash);
  if (prep.limitadoIp)
    return error(429, 'demasiados_intentos', 'Demasiados intentos. Espera unos minutos.', {
      ...ch,
      'Retry-After': '600',
    });
  if (prep.bloqueadoHasta !== null)
    return error(423, 'bloqueado', 'Acceso bloqueado temporalmente por intentos fallidos.', ch, {
      hasta: new Date(prep.bloqueadoHasta).toISOString(),
    });
  const veredicto = await deps.verificarCredenciales(
    correoSintetico(yoId),
    await derivarContrasena(deps.pepper, yoId, pinActual),
  );
  if (veredicto === 'transitorio')
    return error(503, 'no_disponible', 'Servicio no disponible. Intenta de nuevo.', ch);
  await deps.registrar(perfil.usuario, ipHash, veredicto === 'ok');
  if (veredicto !== 'ok') return error(401, 'credenciales', 'El PIN actual es incorrecto.', ch);
  const ok = await deps.actualizarAuth(yoId, {
    contrasena: await derivarContrasena(deps.pepper, yoId, pinNuevo),
  });
  if (!ok) return error(502, 'no_disponible', 'No se pudo cambiar el PIN.', ch);
  return responder(200, { ok: true }, ch);
}
