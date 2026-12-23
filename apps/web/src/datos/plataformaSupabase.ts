import { createClient } from '@supabase/supabase-js';
import { ErrorApi } from './api';
import type { AccionEnlace, ApiPlataforma, Enlace } from './plataforma';

/**
 * Cliente aparte del de la app: entrar al panel no toca la sesión (cifrada) del teléfono, y no
 * se guarda nada: al recargar hay que volver a entrar.
 */
export class PlataformaSupabase implements ApiPlataforma {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private cliente: any = null;

  constructor(
    private readonly url: string,
    private readonly clave: string,
  ) {}

  private get sb() {
    this.cliente ??= createClient(this.url, this.clave, {
      db: { schema: 'kuadra' },
      auth: {
        persistSession: false,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'kuadra-plataforma',
      },
    });
    return this.cliente as ReturnType<typeof createClient>;
  }

  async entrar(correo: string, contrasena: string): Promise<void> {
    const { error } = await this.sb.auth.signInWithPassword({
      email: correo,
      password: contrasena,
    });
    if (!error) return;
    const estado = (error as { status?: number }).status ?? 0;
    if (estado === 0) throw new ErrorApi(0, 'Sin conexión');
    // Solo un 400 dice algo de la contraseña; lo demás (límite de intentos, caída) se avisa aparte.
    if (estado === 400) throw new ErrorApi(401, 'credenciales', 'credenciales');
    throw new ErrorApi(estado, 'no_disponible', estado === 429 ? 'intentos' : 'no_disponible');
  }

  async esAdmin(): Promise<boolean> {
    return (await this.rpc<boolean>('es_plataforma_admin')) === true;
  }

  async rpc<T>(nombre: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error, status } = await this.sb.rpc(nombre, args as never);
    if (error) {
      throw new ErrorApi(status > 0 ? status : 0, error.message, error.code, error.details);
    }
    return data as T;
  }

  async enlace(accion: AccionEnlace): Promise<Enlace> {
    const { data } = await this.sb.auth.getSession();
    let respuesta: Response;
    try {
      respuesta = await fetch(`${this.url}/functions/v1/kuadra-registro`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: this.clave,
          Authorization: `Bearer ${data.session?.access_token ?? ''}`,
        },
        body: JSON.stringify(accion),
      });
    } catch {
      throw new ErrorApi(0, 'Sin conexión');
    }
    const cuerpo = (await respuesta.json().catch(() => ({}))) as Record<string, unknown>;
    if (!respuesta.ok) {
      const codigo = String(cuerpo.error ?? '');
      throw new ErrorApi(respuesta.status, codigo, codigo);
    }
    return cuerpo as unknown as Enlace;
  }

  async salir(): Promise<void> {
    await this.sb.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }
}
