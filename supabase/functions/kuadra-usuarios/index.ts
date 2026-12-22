// Edge Function kuadra-usuarios (verify_jwt = true; ademas se valida el JWT con getUser):
// crear usuarios, cambiar PIN y cerrar sesiones.
// Archivos que necesita al desplegar: index.ts, logica.ts y _compartido/{cors,derivar,http,validacion}.ts
//
// Cierre de sesiones (decision): supabase-js no permite revocar los tokens de un tercero con la
// clave de servicio (admin.signOut exige el JWT del propio usuario). Se obtiene uno sin conocer el
// PIN: admin.generateLink (magiclink, no envia correo) -> verifyOtp con el hash -> admin.signOut
// (jwt, 'global'), que borra todas las sesiones y refresh tokens del usuario. Limite: el access
// token ya emitido sigue valido hasta que expire (1 h por defecto; se puede acortar en Auth).
// Ademas se fija kuadra.perfiles.sesiones_revocadas_en para que la app borre sus datos locales.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { origenesPermitidos } from '../_compartido/cors.ts';
import { manejarUsuarios, type DepsUsuarios, type ResultadoInsercion } from './logica.ts';

const url = Deno.env.get('SUPABASE_URL') ?? '';
const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const servicio = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const pepper = Deno.env.get('KUADRA_PIN_PEPPER') ?? '';
const opciones = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
};

const admin = createClient(url, servicio, opciones);
const kuadra = admin.schema('kuadra');

function resultado(error: { code?: string } | null): ResultadoInsercion {
  if (!error) return 'ok';
  if (error.code === 'KU402') return 'suscripcion_vencida';
  return error.code === '23505' ? 'duplicado' : 'error';
}

const deps: DepsUsuarios = {
  pepper,
  origenes: origenesPermitidos(Deno.env.get('KUADRA_ORIGENES')),
  async usuarioDeJwt(jwt) {
    const { data, error } = await admin.auth.getUser(jwt);
    return error || !data.user ? null : { id: data.user.id };
  },
  async membresia(orgId, perfilId) {
    const { data, error } = await kuadra
      .from('membresias')
      .select('rol, activo, organizaciones!inner(activa)')
      .eq('org_id', orgId)
      .eq('perfil_id', perfilId)
      .maybeSingle();
    if (error) throw new Error('membresia');
    if (!data) return null;
    const org = data.organizaciones as unknown as { activa: boolean } | { activa: boolean }[];
    const activa = Array.isArray(org) ? org[0]?.activa === true : org?.activa === true;
    return { rol: data.rol, activo: data.activo === true && activa };
  },
  async soloLectura(orgId) {
    // Si la consulta falla se sigue: la base de datos lo exige igual al insertar.
    const { data, error } = await kuadra.rpc('org_solo_lectura', { p_org: orgId });
    return !error && data === true;
  },
  async perfilPorUsuario(usuario) {
    const { data, error } = await kuadra
      .from('perfiles')
      .select('id')
      .eq('usuario', usuario)
      .maybeSingle();
    if (error) throw new Error('perfil');
    return data as { id: string } | null;
  },
  async perfilPorId(id) {
    const { data, error } = await kuadra
      .from('perfiles')
      .select('id, usuario')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error('perfil');
    return data as { id: string; usuario: string } | null;
  },
  async crearAuth(correo, contrasena) {
    const { data, error } = await admin.auth.admin.createUser({
      email: correo,
      password: contrasena,
      email_confirm: true,
      app_metadata: { kuadra: true },
    });
    return error || !data.user ? null : { id: data.user.id };
  },
  async actualizarAuth(id, cambios) {
    const { error } = await admin.auth.admin.updateUserById(id, {
      ...(cambios.correo ? { email: cambios.correo, email_confirm: true } : {}),
      ...(cambios.contrasena ? { password: cambios.contrasena } : {}),
    });
    return !error;
  },
  async borrarAuth(id) {
    await admin.auth.admin.deleteUser(id);
  },
  async insertarPerfil(p) {
    const { error } = await kuadra.from('perfiles').insert(p);
    return resultado(error);
  },
  async borrarPerfil(id) {
    await kuadra.from('perfiles').delete().eq('id', id);
  },
  async insertarMembresia(orgId, perfilId, rol) {
    const { error } = await kuadra
      .from('membresias')
      .insert({ org_id: orgId, perfil_id: perfilId, rol });
    return resultado(error);
  },
  async auditar(orgId, actor, accion, filaId, datos) {
    // La auditoria no debe impedir la operacion ya hecha.
    await kuadra
      .from('auditoria')
      .insert({ org_id: orgId, actor, accion, tabla: 'perfiles', fila_id: filaId, datos });
  },
  async reiniciarBloqueo(perfilId) {
    await kuadra
      .from('perfiles')
      .update({ pin_intentos_fallidos: 0, bloqueado_hasta: null, bloqueos_consecutivos: 0 })
      .eq('id', perfilId);
  },
  async marcarSesionesRevocadas(perfilId) {
    const { error } = await kuadra
      .from('perfiles')
      .update({ sesiones_revocadas_en: new Date().toISOString() })
      .eq('id', perfilId);
    if (error) throw new Error('marcar');
  },
  async revocarSesiones(_perfilId, correo) {
    try {
      const enlace = await admin.auth.admin.generateLink({ type: 'magiclink', email: correo });
      const hash = enlace.data?.properties?.hashed_token;
      if (enlace.error || !hash) return false;
      const efimero = createClient(url, anon, opciones);
      const { data, error } = await efimero.auth.verifyOtp({ token_hash: hash, type: 'magiclink' });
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
  async preparar(usuario, ipHash) {
    const { data, error } = await kuadra.rpc('acceso_preparar', {
      p_usuario: usuario,
      p_ip_hash: ipHash,
    });
    if (error) throw new Error('acceso_preparar');
    const fila = (Array.isArray(data) ? data[0] : data) as
      { bloqueado_hasta: string | null; limitado_ip: boolean } | undefined;
    return {
      bloqueadoHasta: fila?.bloqueado_hasta ?? null,
      limitadoIp: fila?.limitado_ip === true,
    };
  },
  async registrar(usuario, ipHash, exito) {
    const { error } = await kuadra.rpc('acceso_registrar', {
      p_usuario: usuario,
      p_ip_hash: ipHash,
      p_exito: exito,
    });
    if (error) throw new Error('acceso_registrar');
  },
  async verificarCredenciales(correo, contrasena) {
    const cliente = createClient(url, anon, opciones);
    const { data, error } = await cliente.auth.signInWithPassword({
      email: correo,
      password: contrasena,
    });
    if (!error && data.session) return 'ok';
    return (error?.status ?? 0) >= 500 || error?.name === 'AuthRetryableFetchError'
      ? 'transitorio'
      : 'invalido';
  },
};

Deno.serve((req) =>
  pepper.length < 16
    ? new Response('{"error":"configuracion"}', { status: 500 })
    : manejarUsuarios(req, deps),
);
