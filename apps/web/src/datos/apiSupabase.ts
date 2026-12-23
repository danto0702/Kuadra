import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AdminSupabase } from './adminSupabase';
import { ErrorApi } from './api';
import type { ApiKuadra } from './api';
import { pagosSupabase } from './pagosSupabase';
import type { ApiPagos } from './pagosEnLinea';
import { PlataformaSupabase } from './plataformaSupabase';
import type { ContextoOrg, DescargaRuta, RespuestaAcceso, TablaServidor, Tokens } from './tipos';

// Valores públicos por diseño (docs/CONTRATO_API.md): la seguridad la da RLS.
export const URL_SUPABASE =
  import.meta.env.VITE_SUPABASE_URL ?? 'https://dfzoqenxvpqkzkuakmli.supabase.co';
export const CLAVE_PUBLICABLE =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_G5iw4LT4fX6uzHxmOskAjw_nvNqffbe';

const BUCKET = 'kuadra-comprobantes';

interface ErrorPostgrest {
  code?: string;
  message?: string;
  details?: string;
}

function aErrorApi(error: ErrorPostgrest, estado: number | undefined): ErrorApi {
  const mensaje = error.message ?? 'Error desconocido';
  // Sin estado HTTP = la petición no llegó (sin red).
  let http = estado && estado > 0 ? estado : 0;
  // Reglas de negocio de la base (p. ej. caja cerrada) que PostgREST responde como 500: no se
  // arreglan reintentando.
  if (http >= 500 && (error.code === '55000' || error.code === 'P0001')) http = 409;
  return new ErrorApi(http, mensaje, error.code, error.details);
}

export class ApiSupabase implements ApiKuadra {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private readonly cliente: SupabaseClient<any, 'kuadra', 'kuadra'>;
  private readonly oyentes = new Set<(t: Tokens) => void>();
  readonly admin: AdminSupabase;
  readonly plataforma: PlataformaSupabase;
  readonly pagos: ApiPagos;

  constructor(
    private readonly url: string = URL_SUPABASE,
    private readonly clave: string = CLAVE_PUBLICABLE,
  ) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this.cliente = createClient<any, 'kuadra'>(url, clave, {
      db: { schema: 'kuadra' },
      auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
    });
    this.admin = new AdminSupabase(this.cliente, url, clave);
    this.plataforma = new PlataformaSupabase(url, clave);
    this.pagos = pagosSupabase(url, clave, async () => {
      const { data } = await this.cliente.auth.getSession();
      return data.session?.access_token;
    });
    this.cliente.auth.onAuthStateChange((evento, sesion) => {
      if ((evento === 'TOKEN_REFRESHED' || evento === 'SIGNED_IN') && sesion) {
        const t: Tokens = {
          access_token: sesion.access_token,
          refresh_token: sesion.refresh_token,
          expires_at: sesion.expires_at,
        };
        this.oyentes.forEach((cb) => cb(t));
      }
    });
  }

  async acceso(usuario: string, pin: string): Promise<RespuestaAcceso> {
    let respuesta: Response;
    try {
      respuesta = await fetch(`${this.url}/functions/v1/kuadra-acceso`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: this.clave,
          Authorization: `Bearer ${this.clave}`,
        },
        body: JSON.stringify({ usuario, pin }),
      });
    } catch {
      throw new ErrorApi(0, 'Sin conexión');
    }
    const cuerpo = (await respuesta.json().catch(() => ({}))) as Record<string, unknown>;
    if (!respuesta.ok) {
      throw new ErrorApi(
        respuesta.status,
        String(cuerpo.error ?? 'No pudimos iniciar sesión'),
        String(cuerpo.error ?? ''),
        cuerpo,
      );
    }
    const datos = cuerpo as unknown as RespuestaAcceso;
    await this.establecerSesion(datos);
    return datos;
  }

  async accesoCorreo(correo: string, contrasena: string): Promise<RespuestaAcceso> {
    const { data, error } = await this.cliente.auth.signInWithPassword({
      email: correo,
      password: contrasena,
    });
    if (error || !data.session) {
      const estado = (error as { status?: number } | null)?.status ?? 0;
      if ((error as { code?: string } | null)?.code === 'user_banned') {
        throw new ErrorApi(403, 'cuenta_desactivada', 'cuenta_desactivada');
      }
      if (estado === 0) throw new ErrorApi(0, 'Sin conexión');
      if (estado === 429 || estado >= 500) throw new ErrorApi(estado, 'No disponible');
      throw new ErrorApi(401, 'credenciales', 'credenciales');
    }
    const { data: perfil, error: errorPerfil } = await this.cliente
      .from('perfiles')
      .select('id, usuario, nombre')
      .eq('id', data.session.user.id)
      .maybeSingle();
    if (errorPerfil) throw new ErrorApi(500, errorPerfil.message);
    const activa = perfil ? (await this.mis_contextos()).length > 0 : false;
    if (!perfil || !activa) {
      // Se consulta con la sesión aún abierta, para orientar a quien administra la plataforma.
      const dePlataforma = await this.rpc('es_plataforma_admin', {}).then(
        (r) => r === true,
        () => false,
      );
      await this.cerrarSesion();
      const sinEmpresa = perfil ? 'cuenta_desactivada' : 'sin_organizacion';
      const codigo = dePlataforma ? 'solo_plataforma' : sinEmpresa;
      throw new ErrorApi(403, codigo, codigo);
    }
    return {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      expires_at: data.session.expires_at,
      perfil: perfil as RespuestaAcceso['perfil'],
    };
  }

  async subirArchivo(path: string, archivo: Blob): Promise<void> {
    const { error } = await this.cliente.storage
      .from(BUCKET)
      .upload(path, archivo, { contentType: archivo.type || 'image/webp', upsert: false });
    if (!error) return;
    const e = error as { status?: number; statusCode?: string; message: string };
    // Ya estaba (reintento tras perder la respuesta): se da por subido.
    if (e.statusCode === '409' || /already exists|duplicate/i.test(e.message)) return;
    const estado = e.statusCode && /^\d+$/.test(e.statusCode) ? Number(e.statusCode) : e.status;
    throw new ErrorApi(estado ?? 0, e.message);
  }

  async urlArchivo(path: string): Promise<string> {
    const { data, error } = await this.cliente.storage.from(BUCKET).createSignedUrl(path, 600);
    if (error || !data) throw new ErrorApi(404, error?.message ?? 'Archivo no disponible');
    return data.signedUrl;
  }

  async establecerSesion(tokens: Tokens): Promise<void> {
    const { error } = await this.cliente.auth.setSession({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
    });
    if (error) {
      const estado = (error as { status?: number }).status ?? 401;
      throw new ErrorApi(estado === 0 ? 0 : estado, error.message);
    }
  }

  alCambiarTokens(cb: (t: Tokens) => void): () => void {
    this.oyentes.add(cb);
    return () => this.oyentes.delete(cb);
  }

  async refrescarSesion(): Promise<Tokens | null> {
    const { data, error } = await this.cliente.auth.refreshSession();
    if (error || !data.session) return null;
    return {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      expires_at: data.session.expires_at,
    };
  }

  async cerrarSesion(): Promise<void> {
    await this.cliente.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }

  async mis_contextos(): Promise<ContextoOrg[]> {
    return (await this.rpc('mis_contextos', {})) as ContextoOrg[];
  }

  async descargar_ruta(rutaId: string): Promise<DescargaRuta> {
    return (await this.rpc('descargar_ruta', { p_ruta_id: rutaId })) as DescargaRuta;
  }

  async insertar(tabla: TablaServidor, filas: Array<Record<string, unknown>>): Promise<void> {
    // upsert + ignoreDuplicates = "Prefer: resolution=ignore-duplicates" (ON CONFLICT (id) DO NOTHING).
    const { error, status } = await this.cliente
      .from(tabla)
      .upsert(filas, { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw aErrorApi(error, status);
  }

  async rpc(nombre: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error, status } = await this.cliente.rpc(nombre, args);
    if (error) throw aErrorApi(error, status);
    return data;
  }
}
