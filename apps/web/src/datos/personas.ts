/** Reglas de la app sobre personas. El servidor no impide quedarse sin administrador: se cuida aquí. */
import type { Persona } from './admin';
import type { Rol } from './tipos';

export const ROLES: Array<[Rol, string]> = [
  ['cobrador', 'Cobrador'],
  ['supervisor', 'Supervisor'],
  ['bodeguero', 'Bodeguero'],
  ['admin', 'Administrador'],
];

export const nombreRol = (rol: Rol) => ROLES.find(([v]) => v === rol)![1];

export const RE_USUARIO = /^[a-z0-9._-]{3,32}$/;
export const RE_PIN = /^\d{6}$/;
export const RE_TELEFONO = /^[0-9+() -]{6,20}$/;

/** Motivo por el que ese cambio de rol o de estado no se permite, o null. */
export function impideCambio(
  persona: Persona,
  cambio: { rol?: Rol; activo?: boolean },
  personas: readonly Persona[],
  yoId: string,
): string | null {
  const dejaDeAdministrar =
    persona.rol === 'admin' &&
    persona.activo &&
    ((cambio.rol !== undefined && cambio.rol !== 'admin') || cambio.activo === false);
  if (!dejaDeAdministrar) return null;
  const otros = personas.filter(
    (p) => p.rol === 'admin' && p.activo && p.perfil_id !== persona.perfil_id,
  );
  if (otros.length === 0) {
    return 'La empresa no puede quedarse sin un administrador activo. Nombra otro primero.';
  }
  if (persona.perfil_id === yoId) {
    return 'No puedes quitarte tu propio acceso. Pídeselo a otro administrador.';
  }
  return null;
}
