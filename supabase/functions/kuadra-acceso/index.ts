// Edge Function kuadra-acceso (verify_jwt = false): inicio de sesion con usuario + PIN.
// Archivos que necesita al desplegar: index.ts, logica.ts y _compartido/{cors,derivar,http,validacion}.ts
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { origenesPermitidos } from '../_compartido/cors.ts';
import { manejarAcceso, type DepsAcceso } from './logica.ts';

const url = Deno.env.get('SUPABASE_URL') ?? '';
const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const servicio = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const pepper = Deno.env.get('KUADRA_PIN_PEPPER') ?? '';
const opciones = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
};

const admin = createClient(url, servicio, opciones);
const kuadra = admin.schema('kuadra');

const deps: DepsAcceso = {
  pepper,
  origenes: origenesPermitidos(Deno.env.get('KUADRA_ORIGENES')),
  async preparar(usuario, ipHash) {
    const { data, error } = await kuadra.rpc('acceso_preparar', {
      p_usuario: usuario,
      p_ip_hash: ipHash,
    });
    if (error) throw new Error('acceso_preparar');
    const fila = (Array.isArray(data) ? data[0] : data) as
      | { perfil_id: string | null; bloqueado_hasta: string | null; limitado_ip: boolean }
      | undefined;
    return {
      perfilId: fila?.perfil_id ?? null,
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
  async iniciarSesion(correo, contrasena) {
    // Cliente anon nuevo por intento: sin estado compartido entre peticiones.
    const cliente = createClient(url, anon, opciones);
    const { data, error } = await cliente.auth.signInWithPassword({
      email: correo,
      password: contrasena,
    });
    if (error || !data.session) {
      if ((error as { code?: string } | null)?.code === 'user_banned')
        return { ok: false, transitorio: false, desactivada: true };
      const transitorio = (error?.status ?? 0) >= 500 || error?.name === 'AuthRetryableFetchError';
      return { ok: false, transitorio };
    }
    return {
      ok: true,
      sesion: {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        expires_at:
          data.session.expires_at ?? Math.floor(Date.now() / 1000) + data.session.expires_in,
      },
    };
  },
  async perfil(id) {
    const { data } = await kuadra
      .from('perfiles')
      .select('id, usuario, nombre')
      .eq('id', id)
      .maybeSingle();
    return (data as { id: string; usuario: string; nombre: string } | null) ?? null;
  },
  async tieneMembresiaActiva(id) {
    const { data, error } = await kuadra
      .from('membresias')
      .select('org_id, organizaciones!inner(activa)')
      .eq('perfil_id', id)
      .eq('activo', true)
      .eq('organizaciones.activa', true)
      .limit(1);
    if (error) throw new Error('membresias');
    return (data ?? []).length > 0;
  },
};

if (pepper.length < 16)
  console.error('KUADRA_PIN_PEPPER no esta configurado o es demasiado corto.');

Deno.serve((req) =>
  pepper.length < 16
    ? new Response('{"error":"configuracion"}', { status: 500 })
    : manejarAcceso(req, deps),
);
