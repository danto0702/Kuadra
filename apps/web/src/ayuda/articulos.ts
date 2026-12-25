/** Todas las preguntas frecuentes. Cada frase describe algo que la app hace hoy. */
import { ACCESO } from './articulos/acceso';
import { ASISTENTE } from './articulos/asistente';
import { CAJA } from './articulos/caja';
import { CLIENTES } from './articulos/clientes';
import { COBROS } from './articulos/cobros';
import { EQUIPO } from './articulos/equipo';
import { GENERAL } from './articulos/general';
import type { Articulo } from './tipos';

export const ARTICULOS: Articulo[] = [
  ...ACCESO,
  ...COBROS,
  ...ASISTENTE,
  ...CLIENTES,
  ...CAJA,
  ...EQUIPO,
  ...GENERAL,
];
