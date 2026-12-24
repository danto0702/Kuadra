import type { Rol } from '../../datos/tipos';

export interface Seccion {
  ruta: string;
  etiqueta: string;
  roles: Rol[];
}

/** Secciones de /configuracion. El supervisor solo ve lo que puede usar (consultar plantillas). */
export const SECCIONES: Seccion[] = [
  { ruta: 'rutas', etiqueta: 'Rutas', roles: ['admin'] },
  { ruta: 'personas', etiqueta: 'Personas', roles: ['admin'] },
  { ruta: 'plantillas', etiqueta: 'Plantillas', roles: ['admin', 'supervisor'] },
  { ruta: 'empresa', etiqueta: 'Empresa', roles: ['admin'] },
  { ruta: 'pagos', etiqueta: 'QR y llaves', roles: ['admin'] },
  { ruta: 'soporte', etiqueta: 'Soporte', roles: ['admin'] },
];
