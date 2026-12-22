/** Traduce los errores del servidor a mensajes que dicen qué hacer. */
import { ErrorApi } from './api';
import { pesosTxt } from './formato';
import { esSuscripcionVencida, MENSAJE_SOLO_LECTURA } from './suscripcion';

const REGLAS: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [
    /no permite que el cobrador cree/i,
    () => 'Tu empresa no deja que el cobrador cree créditos. Pídeselo a tu supervisor.',
  ],
  [/cliente bloqueado/i, () => 'El cliente está bloqueado: solo un administrador puede prestarle.'],
  [
    /tope de credito del cobrador \((\d+)\)/i,
    (m) => `El valor supera tu tope de crédito (${pesosTxt(Number(m[1]))}).`,
  ],
  [
    /cupo del cliente \((\d+)\)/i,
    (m) => `El valor supera el cupo del cliente (${pesosTxt(Number(m[1]))}).`,
  ],
  [
    /cliente no existe en esa ruta/i,
    () => 'El cliente ya no está en esta ruta. Sincroniza y vuelve a intentarlo.',
  ],
  [/plantilla no existe/i, () => 'Esa plantilla ya no existe. Elige otra.'],
  [
    /solo se renueva un credito activo/i,
    () => 'Ese crédito ya no está activo. Cierra, sincroniza y revisa la ficha.',
  ],
  [
    /supera el nuevo capital/i,
    () => 'El saldo que falta es mayor que el valor nuevo. Presta al menos el saldo.',
  ],
  [
    /sesion de caja/i,
    () => 'La caja no recibe registros (cerrada o en precierre). Elige otra forma de entrega.',
  ],
  [
    /credito con ese id y datos distintos/i,
    () => 'Este crédito ya había quedado guardado. Cierra y revisa la ficha del cliente.',
  ],
  [/sin permiso para crear creditos/i, () => 'No tienes permiso para crear créditos en esta ruta.'],
  [/plantillas_org_nombre_uq/i, () => 'Ya hay una plantilla con ese nombre.'],
  [/clientes_bloqueo_motivo_chk/i, () => 'Escribe el motivo del bloqueo.'],
];

/** Códigos con los que `kuadra-usuarios` responde ya en lenguaje claro. */
const DE_LA_FUNCION = ['prohibido', 'solicitud_invalida', 'no_encontrado', 'revocacion_parcial'];

/** El plan no permite más rutas activas. */
export function esLimiteDeRutas(err: unknown): boolean {
  return err instanceof ErrorApi && err.codigo === 'KU403';
}

export function mensajeServidor(err: unknown, porDefecto: string): string {
  if (!(err instanceof ErrorApi)) return err instanceof Error ? err.message : porDefecto;
  if (err.estado === 0) return 'Sin conexión. Revisa tu señal y vuelve a intentarlo.';
  if (esSuscripcionVencida(err)) return MENSAJE_SOLO_LECTURA;
  // Límite de rutas del plan: el servidor ya lo explica; la pantalla agrega el enlace a /plan.
  if (err.codigo === 'KU403') return `${err.message.replace(/\.$/, '')}.`;
  for (const [patron, texto] of REGLAS) {
    const m = patron.exec(err.message);
    if (m) return texto(m);
  }
  if (err.codigo === 'ya_miembro') return 'Esa persona ya es parte de tu empresa.';
  if (err.codigo === 'credenciales') return 'El PIN actual es incorrecto.';
  if (err.estado === 423 || err.estado === 429) {
    return 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.';
  }
  if (DE_LA_FUNCION.includes(err.codigo ?? '')) return err.message;
  if (err.codigo === '42501') return 'No tienes permiso para hacer esto.';
  return porDefecto;
}
