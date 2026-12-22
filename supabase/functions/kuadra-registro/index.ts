// Edge Function kuadra-registro (verify_jwt = false; las acciones de plataforma validan el JWT con
// getUser): planes publicos, solicitudes, activacion de empresas y cambio de contrasena.
// Archivos que necesita al desplegar: index.ts, logica.ts y _compartido/{cors,derivar,http,validacion}.ts
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { origenesPermitidos } from '../_compartido/cors.ts';
import { manejarRegistro, type DepsRegistro, type Invitacion, type Rpc } from './logica.ts';

const url = Deno.env.get('SUPABASE_URL') ?? '';
const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const servicio = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const pepper = Deno.env.get('KUADRA_PIN_PEPPER') ?? '';
const opciones = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
};

const admin = createClient(url, servicio, opciones);
const kuadra = admin.schema('kuadra');

async function rpc<T>(nombre: string, args: Record<string, unknown>): Promise<Rpc<T>> {
  const { data, error } = await kuadra.rpc(nombre, args);
  return error ? { ok: false, codigo: error.code ?? '' } : { ok: true, valor: data as T };
}

async function obligatoria<T>(nombre: string, args: Record<string, unknown>): Promise<T> {
  const r = await rpc<T>(nombre, args);
  if (!r.ok) throw new Error(nombre);
  return r.valor;
}

const deps: DepsRegistro = {
  pepper,
  origenes: origenesPermitidos(Deno.env.get('KUADRA_ORIGENES')),
  limitar: (accion, ipHash) =>
    obligatoria<boolean>('registro_limitar', { p_accion: accion, p_ip_hash: ipHash }),
  planes: () => obligatoria<Record<string, unknown>>('registro_planes', {}),
  async solicitar(solicitud, ipHash) {
    await obligatoria('registro_solicitar', { p: solicitud, p_ip_hash: ipHash });
  },
  async usuarioDeJwt(jwt) {
    const { data, error } = await admin.auth.getUser(jwt);
    return error || !data.user ? null : { id: data.user.id };
  },
  enlaceActivacion: (actor, solicitudId, tokenHash) =>
    rpc('registro_enlace', { p_actor: actor, p_solicitud: solicitudId, p_token_hash: tokenHash }),
  consultar: (tokenHash) =>
    obligatoria<Invitacion | null>('registro_consultar', { p_token_hash: tokenHash }),
  async crearCuenta(correo, contrasena) {
    const { data, error } = await admin.auth.admin.createUser({
      email: correo,
      password: contrasena,
      email_confirm: true,
      app_metadata: { kuadra: true },
    });
    if (error || !data.user) {
      const codigo = (error as { code?: string } | null)?.code;
      return { ok: false, existe: codigo === 'email_exists' || codigo === 'user_already_exists' };
    }
    return { ok: true, id: data.user.id };
  },
  async borrarCuenta(id) {
    // Si la activacion alcanzo a guardarse, la llave foranea del perfil impide borrar la cuenta.
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) console.error('kuadra-registro: no se pudo borrar la cuenta recien creada');
  },
  activar: (tokenHash, uid, usuario, persona, version) =>
    rpc('registro_activar', {
      p_token_hash: tokenHash,
      p_uid: uid,
      p_usuario: usuario,
      p_persona: persona,
      p_version_terminos: version,
    }),
  destinoClave: (actor, orgId) => rpc('registro_clave_destino', { p_actor: actor, p_org: orgId }),
  async cuenta(id) {
    const { data, error } = await admin.auth.admin.getUserById(id);
    if (error || !data.user?.email) return null;
    return { correo: data.user.email, exclusiva: data.user.app_metadata?.kuadra === true };
  },
  enlaceClave: (actor, orgId, tokenHash) =>
    rpc('registro_clave_enlace', { p_actor: actor, p_org: orgId, p_token_hash: tokenHash }),
  consumirClave: (tokenHash) =>
    obligatoria<string | null>('registro_clave_consumir', { p_token_hash: tokenHash }),
  async liberarClave(tokenHash) {
    await obligatoria('registro_clave_liberar', { p_token_hash: tokenHash });
  },
  async cambiarContrasena(id, contrasena) {
    const { error } = await admin.auth.admin.updateUserById(id, { password: contrasena });
    return !error;
  },
  async cerrarSesiones(correo, contrasena) {
    // Se abre una sesion con la contrasena nueva y con ella se cierran todas (incluida esa).
    try {
      const efimero = createClient(url, anon, opciones);
      const { data, error } = await efimero.auth.signInWithPassword({
        email: correo,
        password: contrasena,
      });
      if (error || !data.session) return false;
      const { error: errSalida } = await admin.auth.admin.signOut(
        data.session.access_token,
        'global',
      );
      return !errSalida;
    } catch {
      return false;
    }
  },
};

if (pepper.length < 16)
  console.error('KUADRA_PIN_PEPPER no esta configurado o es demasiado corto.');

Deno.serve((req) =>
  pepper.length < 16
    ? new Response('{"error":"configuracion"}', { status: 500 })
    : manejarRegistro(req, deps),
);
