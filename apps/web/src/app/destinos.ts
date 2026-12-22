export interface Destino {
  ruta: string;
  etiqueta: string;
  icono: string;
  /** Solo para administrador y supervisor. */
  soloGestion?: boolean;
}

/** Los 4 destinos de la barra inferior en móvil. */
export const DESTINOS_PRINCIPALES: Destino[] = [
  { ruta: '/', etiqueta: 'Ruta', icono: 'route' },
  { ruta: '/cobros', etiqueta: 'Cobros', icono: 'money' },
  { ruta: '/caja', etiqueta: 'Caja', icono: 'dash' },
  { ruta: '/mas', etiqueta: 'Más', icono: 'list-check' },
];

/** Destinos que en móvil viven dentro de "Más". */
export const DESTINOS_SECUNDARIOS: Destino[] = [
  { ruta: '/clientes', etiqueta: 'Clientes', icono: 'people' },
  { ruta: '/mapa', etiqueta: 'Mapa', icono: 'map' },
  { ruta: '/gastos', etiqueta: 'Gastos', icono: 'doc' },
  { ruta: '/verificacion', etiqueta: 'Verificación', icono: 'check', soloGestion: true },
  { ruta: '/reportes', etiqueta: 'Reportes', icono: 'chart', soloGestion: true },
  { ruta: '/configuracion', etiqueta: 'Configuración', icono: 'lock', soloGestion: true },
];

/** Barra lateral en escritorio: principales (sin "Más") + secundarios. */
export const DESTINOS_ESCRITORIO: Destino[] = [
  ...DESTINOS_PRINCIPALES.filter((d) => d.ruta !== '/mas'),
  ...DESTINOS_SECUNDARIOS,
  DESTINOS_PRINCIPALES.find((d) => d.ruta === '/mas')!,
];

export function esGestion(rol: string | undefined): boolean {
  return rol === 'admin' || rol === 'supervisor';
}

export function destinosPara(destinos: Destino[], rol: string | undefined): Destino[] {
  return destinos.filter((d) => !d.soloGestion || esGestion(rol));
}
