/** Reglas puras sobre la cuenta y el PIN. */

/** Dominio del correo sintético de las cuentas de usuario + PIN (docs/CONTRATO_API.md). */
export const DOMINIO_USUARIOS = 'usuarios.kuadra.pascalia.lat';

export type ClaseCuenta = 'usuario' | 'correo';

/**
 * Clase de cuenta según el claim `email` del token guardado en la bóveda. No verifica la firma:
 * solo decide qué se le pide a la persona. Si no se puede leer, es una cuenta de usuario.
 */
export function claseCuenta(accessToken: string | undefined): ClaseCuenta {
  try {
    const parte = (accessToken ?? '').split('.')[1] ?? '';
    const base = parte.replace(/-/g, '+').replace(/_/g, '/');
    const claro = atob(base.padEnd(Math.ceil(base.length / 4) * 4, '='));
    const { email } = JSON.parse(claro) as { email?: unknown };
    if (typeof email !== 'string' || !email.includes('@')) return 'usuario';
    return email.toLowerCase().endsWith(`@${DOMINIO_USUARIOS}`) ? 'usuario' : 'correo';
  } catch {
    return 'usuario';
  }
}

/** Los 6 dígitos suben o bajan de a uno (123456, 654321; también dando la vuelta: 890123). */
function esSecuencia(pin: string): boolean {
  return [1, 9].some((paso) =>
    [...pin].every((d, i) => i === 0 || Number(d) === (Number(pin[i - 1]) + paso) % 10),
  );
}

/** Por qué no sirve el PIN nuevo; `null` si sirve. */
export function motivoPinDebil(nuevo: string, actual: string): string | null {
  if (!/^\d{6}$/.test(nuevo)) return 'El PIN tiene 6 dígitos.';
  if (nuevo === actual) return 'El PIN nuevo debe ser distinto del actual.';
  if (/^(\d)\1{5}$/.test(nuevo)) return 'No uses los 6 dígitos iguales.';
  if (esSecuencia(nuevo)) return 'No uses números seguidos, como 123456 o 654321.';
  return null;
}
