// Validacion estricta de entradas (sin APIs de Deno).

export type Resultado<T> = { ok: true; valor: T } | { ok: false; mensaje: string };

export const RE_USUARIO = /^[a-z0-9._-]{3,32}$/;
export const RE_PIN = /^[0-9]{6}$/;
export const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const RE_TELEFONO = /^[0-9+() -]{6,20}$/;
export const ROLES = ['cobrador', 'supervisor', 'bodeguero', 'admin'] as const;
export type Rol = (typeof ROLES)[number];

export function esObjeto(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** Usuario en minusculas y sin espacios en los extremos, o null si no cumple el formato. */
export function normalizarUsuario(x: unknown): string | null {
  if (typeof x !== 'string') return null;
  const u = x.trim().toLowerCase();
  return RE_USUARIO.test(u) ? u : null;
}

export function esPin(x: unknown): x is string {
  return typeof x === 'string' && RE_PIN.test(x);
}

export function esUuid(x: unknown): x is string {
  return typeof x === 'string' && RE_UUID.test(x);
}

function clavesValidas(o: Record<string, unknown>, permitidas: string[]): boolean {
  return Object.keys(o).every((k) => permitidas.includes(k));
}

export type EntradaAcceso = { usuario: string; pin: string };

export function parsearAcceso(cuerpo: unknown): Resultado<EntradaAcceso> {
  const invalido = { ok: false, mensaje: 'Usuario o PIN con formato invalido.' } as const;
  if (!esObjeto(cuerpo) || !clavesValidas(cuerpo, ['usuario', 'pin'])) return invalido;
  const usuario = normalizarUsuario(cuerpo.usuario);
  if (usuario === null || !esPin(cuerpo.pin)) return invalido;
  return { ok: true, valor: { usuario, pin: cuerpo.pin } };
}

export type AccionUsuarios =
  | {
      accion: 'crear';
      org_id: string;
      usuario: string;
      nombre: string;
      telefono: string | null;
      rol: Rol;
      pin: string;
    }
  | { accion: 'cambiar_pin'; org_id: string; perfil_id: string; pin: string }
  | { accion: 'cambiar_pin_propio'; pin_actual: string; pin: string }
  | { accion: 'cerrar_sesiones'; org_id: string; perfil_id: string };

export function parsearUsuarios(cuerpo: unknown): Resultado<AccionUsuarios> {
  const no = (mensaje: string): Resultado<AccionUsuarios> => ({ ok: false, mensaje });
  if (!esObjeto(cuerpo)) return no('El cuerpo debe ser un objeto JSON.');
  switch (cuerpo.accion) {
    case 'crear': {
      if (
        !clavesValidas(cuerpo, ['accion', 'org_id', 'usuario', 'nombre', 'telefono', 'rol', 'pin'])
      )
        return no('Hay campos que no corresponden a esta accion.');
      if (!esUuid(cuerpo.org_id)) return no('org_id invalido.');
      const usuario = normalizarUsuario(cuerpo.usuario);
      if (usuario === null)
        return no('El usuario debe tener 3 a 32 caracteres: a-z, 0-9, punto, guion o guion bajo.');
      const nombre = typeof cuerpo.nombre === 'string' ? cuerpo.nombre.trim() : '';
      if (nombre.length < 2 || nombre.length > 120)
        return no('El nombre debe tener entre 2 y 120 caracteres.');
      let telefono: string | null = null;
      if (cuerpo.telefono !== undefined && cuerpo.telefono !== null) {
        if (typeof cuerpo.telefono !== 'string' || !RE_TELEFONO.test(cuerpo.telefono.trim()))
          return no('Telefono invalido.');
        telefono = cuerpo.telefono.trim();
      }
      const rol = ROLES.find((r) => r === cuerpo.rol);
      if (rol === undefined) return no('Rol invalido.');
      if (!esPin(cuerpo.pin)) return no('El PIN debe tener exactamente 6 digitos.');
      return {
        ok: true,
        valor: {
          accion: 'crear',
          org_id: cuerpo.org_id,
          usuario,
          nombre,
          telefono,
          rol,
          pin: cuerpo.pin,
        },
      };
    }
    case 'cambiar_pin': {
      if (!clavesValidas(cuerpo, ['accion', 'org_id', 'perfil_id', 'pin_actual', 'pin']))
        return no('Hay campos que no corresponden a esta accion.');
      if (!esPin(cuerpo.pin)) return no('El PIN debe tener exactamente 6 digitos.');
      if (cuerpo.perfil_id === undefined && cuerpo.org_id === undefined) {
        if (!esPin(cuerpo.pin_actual)) return no('El PIN actual debe tener 6 digitos.');
        return {
          ok: true,
          valor: { accion: 'cambiar_pin_propio', pin_actual: cuerpo.pin_actual, pin: cuerpo.pin },
        };
      }
      if (!esUuid(cuerpo.org_id) || !esUuid(cuerpo.perfil_id))
        return no('org_id o perfil_id invalido.');
      if (cuerpo.pin_actual !== undefined)
        return no('Hay campos que no corresponden a esta accion.');
      return {
        ok: true,
        valor: {
          accion: 'cambiar_pin',
          org_id: cuerpo.org_id,
          perfil_id: cuerpo.perfil_id,
          pin: cuerpo.pin,
        },
      };
    }
    case 'cerrar_sesiones': {
      if (!clavesValidas(cuerpo, ['accion', 'org_id', 'perfil_id']))
        return no('Hay campos que no corresponden a esta accion.');
      if (!esUuid(cuerpo.org_id) || !esUuid(cuerpo.perfil_id))
        return no('org_id o perfil_id invalido.');
      return {
        ok: true,
        valor: { accion: 'cerrar_sesiones', org_id: cuerpo.org_id, perfil_id: cuerpo.perfil_id },
      };
    }
    default:
      return no('Accion desconocida.');
  }
}
