/** Cambiar el PIN propio y volver a conectar la cuenta sin perder lo que no se ha enviado. */
import { ErrorApi } from '../datos/api';
import type { ApiKuadra } from '../datos/api';
import type { RespuestaAcceso } from '../datos/tipos';
import { ErrorPerfilDistinto } from './acceso';
import type { ServicioAcceso } from './acceso';

export const MENSAJE_PIN_DE_CUENTA =
  'El PIN de tu cuenta no es el de este teléfono: tu administrador te puso otro. Escríbelo.';

export type ResultadoCambio =
  /** `conectado` falso: el PIN cambió, pero falta reconectar la cuenta. */
  | { tipo: 'ok'; conectado: boolean; aviso?: string }
  /** La cuenta tiene otro PIN: hay que pedirlo y repetir. */
  | { tipo: 'pin_cuenta'; mensaje: string }
  /** La sesión ya no sirve: antes hay que reconectar. */
  | { tipo: 'sesion' }
  | { tipo: 'error'; mensaje: string };

export type Credenciales =
  { tipo: 'usuario'; pin: string } | { tipo: 'correo'; correo: string; contrasena: string };

export type ResultadoReconexion =
  | { tipo: 'ok'; pinDistinto: boolean }
  /** Cerraron las sesiones a propósito: hay que borrar. */
  | { tipo: 'revocada' }
  | { tipo: 'error'; mensaje: string };

interface Dependencias {
  acceso: ServicioAcceso;
  api: ApiKuadra;
}

function esperaTexto(err: ErrorApi): string {
  const hasta = (err.detalle as { hasta?: string } | undefined)?.hasta;
  if (!hasta) return 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.';
  const hora = new Intl.DateTimeFormat('es-CO', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(hasta));
  return `Demasiados intentos. Vuelve a intentarlo a las ${hora}.`;
}

/** Errores comunes a cambiar el PIN y a reconectar. */
function mensajeComun(err: ErrorApi): string | null {
  if (err.codigo === 'cuenta_desactivada') {
    return 'Tu cuenta está desactivada. Habla con el administrador.';
  }
  if (err.estado === 423) return esperaTexto(err);
  if (err.estado === 429) {
    return 'Hay demasiados intentos desde esta conexión. Espera unos minutos.';
  }
  return null;
}

/** La petición pudo llegar al servidor aunque no volviera la respuesta. */
const respuestaPerdida = (err: ErrorApi) => [0, 408, 500, 502, 504].includes(err.estado);

export async function cambiarPin(
  { acceso, api }: Dependencias,
  datos: { actual: string; nuevo: string; pinCuenta?: string },
): Promise<ResultadoCambio> {
  const { actual, nuevo, pinCuenta } = datos;
  // Cuenta de correo: el PIN es solo de este teléfono; al servidor no se le pregunta nada.
  if (acceso.claseCuenta() === 'correo') {
    try {
      await acceso.cambiarPinLocal(actual, nuevo);
      return { tipo: 'ok', conectado: true };
    } catch {
      return { tipo: 'error', mensaje: 'No pudimos cambiar el PIN. Sigue sirviendo el actual.' };
    }
  }
  const usuario = (await acceso.registro())?.usuario ?? '';
  const entrar = () => acceso.conectar(() => api.acceso(usuario, nuevo));
  const pedir = () =>
    api.admin.usuarios({ accion: 'cambiar_pin', pin_actual: pinCuenta ?? actual, pin: nuevo });
  let sesion: RespuestaAcceso | null = null;
  try {
    try {
      await pedir();
    } catch (err) {
      // El JWT pudo vencer: se renueva y se repite una vez.
      if (!(err instanceof ErrorApi) || err.estado !== 401 || err.codigo === 'credenciales') {
        throw err;
      }
      const tokens = await api.refrescarSesion().catch(() => undefined);
      if (tokens === null) return { tipo: 'sesion' };
      if (!tokens) {
        return { tipo: 'error', mensaje: 'Sin conexión. No cambiamos nada: inténtalo con señal.' };
      }
      await pedir();
    }
  } catch (err) {
    if (!(err instanceof ErrorApi)) {
      return { tipo: 'error', mensaje: 'No pudimos cambiar el PIN. Sigue sirviendo el actual.' };
    }
    if (err.estado === 401 && err.codigo === 'credenciales') {
      return {
        tipo: 'pin_cuenta',
        mensaje: pinCuenta
          ? 'Ese tampoco es el PIN de tu cuenta. Escríbelo de nuevo o pídeselo a tu administrador.'
          : MENSAJE_PIN_DE_CUENTA,
      };
    }
    if (!respuestaPerdida(err)) {
      return {
        tipo: 'error',
        mensaje:
          mensajeComun(err) ??
          (err.estado === 402
            ? 'El plan de tu empresa venció y el servidor no permitió el cambio. No cambiamos nada.'
            : err.estado === 401
              ? 'No pudimos confirmar tu sesión. No cambiamos nada: inténtalo de nuevo.'
              : 'El servidor no pudo cambiar el PIN. No cambiamos nada: inténtalo en un momento.'),
      };
    }
    // No se sabe si cambió: si el PIN nuevo entra, cambió.
    try {
      sesion = await entrar();
    } catch (otro) {
      return {
        tipo: 'error',
        mensaje:
          otro instanceof ErrorApi && otro.estado === 401
            ? 'No se cambió el PIN. Inténtalo de nuevo.'
            : 'No sabemos si el cambio llegó. Este teléfono sigue abriendo con tu PIN actual. Si te pide reconectar, prueba el PIN nuevo y, si no sirve, el anterior; después repite el cambio.',
      };
    }
  }

  // El servidor ya cambió (y cerró las sesiones). Primero el teléfono, que no depende de la red.
  let aviso: string | undefined;
  try {
    await acceso.cambiarPinLocal(actual, nuevo);
  } catch {
    aviso =
      'El PIN de tu cuenta cambió, pero este teléfono sigue abriendo con el anterior. Repite el cambio para unificarlos.';
  }
  try {
    await acceso.adoptarSesion(sesion ?? (await entrar()));
  } catch {
    return {
      tipo: 'ok',
      conectado: false,
      aviso: `${aviso ?? 'Tu PIN quedó cambiado.'} Falta volver a conectar tu cuenta: hazlo con el PIN nuevo cuando tengas señal.`,
    };
  }
  return { tipo: 'ok', conectado: true, aviso };
}

export async function reconectar(
  { acceso, api }: Dependencias,
  credenciales: Credenciales,
): Promise<ResultadoReconexion> {
  try {
    const usuario = (await acceso.registro())?.usuario ?? '';
    const sesion = await acceso.conectar(() =>
      credenciales.tipo === 'usuario'
        ? api.acceso(usuario, credenciales.pin)
        : api.accesoCorreo(credenciales.correo.trim(), credenciales.contrasena),
    );
    if (await acceso.sesionRevocada()) return { tipo: 'revocada' };
    await acceso.adoptarSesion(sesion);
    return {
      tipo: 'ok',
      pinDistinto:
        credenciales.tipo === 'usuario' && !(await acceso.verificarPin(credenciales.pin)),
    };
  } catch (err) {
    if (err instanceof ErrorPerfilDistinto) return { tipo: 'error', mensaje: err.message };
    const fallo = 'No pudimos reconectar. Tus registros siguen guardados: inténtalo de nuevo.';
    if (!(err instanceof ErrorApi)) return { tipo: 'error', mensaje: fallo };
    if (err.estado === 0) {
      return {
        tipo: 'error',
        mensaje: 'Sin conexión. Tus registros siguen guardados: inténtalo con señal.',
      };
    }
    if (err.estado === 401) {
      return {
        tipo: 'error',
        mensaje:
          credenciales.tipo === 'usuario'
            ? 'Ese no es el PIN de tu cuenta.'
            : 'Correo o contraseña incorrectos.',
      };
    }
    return { tipo: 'error', mensaje: mensajeComun(err) ?? fallo };
  }
}
