/**
 * Textos de cada perfil (bienvenida, acceso, «Más» y tutorial) y la elección guardada en este
 * navegador. La elección es solo una comodidad de entrada: el rol real lo da el servidor.
 */
import type { Rol } from '../datos/tipos';

export type PerfilElegible = 'admin' | 'supervisor' | 'cobrador';

export const DESCRIPCIONES: Record<Rol, string> = {
  admin: 'Configuras la empresa, creas rutas y personas, y ves todo.',
  supervisor: 'Acompañas tus rutas asignadas, abres y cierras cajas y verificas comprobantes.',
  cobrador: 'Visitas, cobras y entregas la caja de tu ruta.',
  bodeguero: 'Tu perfil todavía no tiene funciones propias en Kuadra.',
};

export interface Perfil {
  nombre: string;
  icono: string;
  /** Con qué se entra. */
  entrada: string;
  /** Título de la pantalla de entrada. */
  titulo: string;
}

export const PERFILES: Record<PerfilElegible, Perfil> = {
  admin: {
    nombre: 'Dueño o administrador',
    icono: 'building',
    entrada: 'Entras con correo y contraseña.',
    titulo: 'Entra a tu empresa',
  },
  supervisor: {
    nombre: 'Supervisor',
    icono: 'people',
    entrada: 'Entras con el usuario y PIN que te da el administrador.',
    titulo: 'Entra a tus rutas',
  },
  cobrador: {
    nombre: 'Cobrador',
    icono: 'route',
    entrada: 'Entras con usuario y PIN.',
    titulo: 'Entra a tu ruta',
  },
};

export const PERFILES_ELEGIBLES = Object.keys(PERFILES) as PerfilElegible[];

const CLAVE = 'kuadra.perfil';

export function leerPerfil(): PerfilElegible | null {
  try {
    const v = window.localStorage.getItem(CLAVE);
    return PERFILES_ELEGIBLES.find((p) => p === v) ?? null;
  } catch {
    return null;
  }
}

export function guardarPerfil(perfil: PerfilElegible): void {
  try {
    window.localStorage.setItem(CLAVE, perfil);
  } catch {
    // Sin almacenamiento solo se pierde la comodidad.
  }
}

export function olvidarPerfil(): void {
  try {
    window.localStorage.removeItem(CLAVE);
  } catch {
    // Igual que al guardar.
  }
}
