import { CLAVE_PUBLICABLE, URL_SUPABASE, VERSION_TERMINOS } from './config';
import { ErrorRegistro } from './api';

export interface DatosActivacion {
  token: string;
  correo: string;
  contrasena: string;
  usuario: string;
  persona: string;
}

/**
 * Cuenta PascalIA que ya existe: se entra con su contraseña (sin cambiarla) y se llama la RPC.
 * La sesión no se guarda y se cierra solo en este navegador. Supabase se descarga solo aquí.
 */
export async function activarConCuentaExistente(d: DatosActivacion): Promise<void> {
  const { createClient } = await import('@supabase/supabase-js');
  const cliente = createClient(URL_SUPABASE, CLAVE_PUBLICABLE, {
    db: { schema: 'kuadra' },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'kuadra-activacion',
    },
  });
  const entrada = await cliente.auth.signInWithPassword({
    email: d.correo,
    password: d.contrasena,
  });
  if (entrada.error) {
    throw entrada.error.status
      ? new ErrorRegistro(401, 'credenciales', 'La contraseña no es correcta.')
      : new ErrorRegistro(0, 'sin_conexion', 'No hay conexión. Revisa tu internet.');
  }
  try {
    const { error } = await cliente.rpc('activar_solicitud', {
      p_token: d.token,
      p_usuario: d.usuario,
      p_persona: d.persona,
      p_version_terminos: VERSION_TERMINOS,
    });
    if (error) throw errorDeActivacion(error.code);
  } finally {
    await cliente.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }
}

export function errorDeActivacion(codigo: string | undefined): ErrorRegistro {
  if (codigo === 'P0002') return new ErrorRegistro(410, 'enlace_no_valido', 'El enlace ya venció.');
  if (codigo === '23505')
    return new ErrorRegistro(409, 'usuario_ocupado', 'Ese usuario ya está en uso.');
  if (codigo === '42501')
    return new ErrorRegistro(403, 'correo', 'Tu correo no coincide o no está confirmado.');
  return new ErrorRegistro(500, 'interno', 'No pudimos activar la empresa. Escríbenos.');
}
