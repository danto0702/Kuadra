/** Contrato de la ayuda: lo usan el centro de ayuda, las guías y Pascalbot. Todo funciona sin señal. */
import type { Rol } from '../datos/tipos';

export type RolAyuda = Exclude<Rol, 'bodeguero'>;

export type Tema =
  | 'empezar'
  | 'cobros'
  | 'clientes'
  | 'creditos'
  | 'caja'
  | 'gastos'
  | 'verificacion'
  | 'reportes'
  | 'equipo'
  | 'configuracion'
  | 'sin-senal'
  | 'seguridad'
  | 'plan'
  | 'soporte';

export interface Articulo {
  /** Estable y en minúsculas con guiones: va en la dirección (`/ayuda?a=id`). */
  id: string;
  tema: Tema;
  /** Como la haría una persona: «¿Cómo deshago un cobro?». */
  pregunta: string;
  /** Otras formas de preguntarlo y palabras de la calle («me equivoqué de cliente»). Solo para buscar. */
  variantes: string[];
  /** Párrafos cortos. La primera frase ya responde. */
  respuesta: string[];
  /** Pasos numerados con los nombres exactos de los botones entre «». */
  pasos?: string[];
  /** Advertencia importante (p. ej. algo que no se puede deshacer). */
  aviso?: string;
  /** A quién le aplica. Sin esto, a todos. */
  roles?: RolAyuda[];
  /** También se responde sin haber entrado (portada, acceso, PIN y planes). */
  publico?: boolean;
  /** Atajo a la pantalla donde se hace. */
  ir?: { ruta: string; texto: string };
  /** Guía paso a paso relacionada. */
  guia?: string;
  relacionados?: string[];
}

export interface PasoGuia {
  titulo: string;
  parrafos: string[];
  /** Pantalla en la que ocurre el paso: la guía navega hasta ella. */
  ruta?: string;
  /** Valor de `data-tour` del elemento que se resalta. Si no está en pantalla, se explica sin resaltar. */
  ancla?: string;
}

export interface Guia {
  id: string;
  /** Empieza por un verbo: «Cobrar una cuota». */
  titulo: string;
  resumen: string;
  icono: string;
  roles: RolAyuda[];
  /** De 3 a 6 pasos. */
  pasos: PasoGuia[];
}
