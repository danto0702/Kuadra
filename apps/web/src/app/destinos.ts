export interface Destino {
  ruta: string;
  etiqueta: string;
  icono: string;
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
  { ruta: '/gastos', etiqueta: 'Gastos', icono: 'doc' },
  { ruta: '/verificacion', etiqueta: 'Verificación', icono: 'check' },
  { ruta: '/reportes', etiqueta: 'Reportes', icono: 'chart' },
  { ruta: '/configuracion', etiqueta: 'Configuración', icono: 'lock' },
];

/** Barra lateral en escritorio: principales (sin "Más") + secundarios. */
export const DESTINOS_ESCRITORIO: Destino[] = [
  ...DESTINOS_PRINCIPALES.filter((d) => d.ruta !== '/mas'),
  ...DESTINOS_SECUNDARIOS,
  DESTINOS_PRINCIPALES.find((d) => d.ruta === '/mas')!,
];
