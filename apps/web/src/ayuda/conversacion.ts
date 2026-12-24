/** Lo que responde Pascalbot: reglas fijas y el buscador local. Sin IA ni servidor. */
import { buscar, decidir, normalizar, soloPalabrasConocidas, visiblesPara } from './buscar';
import type { Articulo, Tema } from './tipos';
import type { Rol } from '../datos/tipos';

export type Pose = 'saluda' | 'explica' | 'piensa' | 'listo';

export const WHATSAPP = '573123885012';
export const CORREO = 'contacto@pascalia.lat';

export interface Mensaje {
  id: number;
  de: 'yo' | 'bot';
  pose?: Pose;
  texto?: string[];
  /** Artículo que responde. */
  articulo?: string;
  /** Preguntas que se ofrecen como botones. */
  opciones?: string[];
  tituloOpciones?: string;
  /** Muestra las salidas: ver todas, WhatsApp y correo. */
  contacto?: boolean;
  /** Duda sin datos personales, para el mensaje de WhatsApp. */
  duda?: string;
  /** Todas las preguntas, para quien no ha entrado. */
  lista?: boolean;
  /** Atajo cuando no responde un artículo. */
  ir?: { ruta: string; texto: string };
  /** Respuesta a «¿Te sirvió?». */
  util?: boolean;
}

export type Respuesta = Omit<Mensaje, 'id' | 'de'>;

export interface Entorno {
  rol: Rol | null;
  articulos: Articulo[];
}

export function enlaceContacto(duda?: string): string {
  const texto = `Hola, escribo desde Kuadra.${duda ? ` Mi duda: ${duda}` : ''}`;
  return `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(texto)}`;
}

/** Datos pegados o preguntas por los datos de un cliente: Pascalbot no los tiene. */
export function pideDatosPersonales(texto: string): boolean {
  if (/\S+@\S+\.\S+/.test(texto) || /\d(?:[\s.-]?\d){6,}/.test(texto)) return true;
  const t = normalizar(texto);
  // «¿Dónde veo cuánto me debe un cliente?» es una duda de uso y se responde normal.
  if (/^(como|donde|en donde)\b/.test(t)) return false;
  return (
    /\b(cuanto|que tanto) (me |le |nos )?(debe|adeuda)\b(?! (un|una|el|la|mi|cada)\b)/.test(t) ||
    /\b(telefono|numero|direccion|cedula|saldo|deuda) de (?!(un|una|el|la|los|las|mi|mis|cada)\b)[a-z]+/.test(
      t,
    )
  );
}

export function responder(texto: string, { rol, articulos }: Entorno): Respuesta {
  const t = normalizar(texto);
  const corta = t.split(' ').length <= 4;
  if (corta && /^(hola|holi|buenas|buenos dias|hey|quiubo|que mas)\b/.test(t)) {
    return { pose: 'saluda', texto: ['¡Hola! ¿Qué quieres hacer en Kuadra?'] };
  }
  if (corta && /\bgracias\b/.test(t)) {
    return { pose: 'listo', texto: ['¡Con gusto! Aquí estoy si te sale otra duda.'] };
  }
  if (
    /\b(hablar con (una |un )?(persona|alguien|asesor|humano|soporte)|persona real|asesor|humano|contactar (a )?(soporte|pascalia))\b/.test(
      t,
    )
  ) {
    return {
      pose: 'explica',
      texto: ['Claro. Puedes escribirle al equipo de PascalIA:'],
      contacto: true,
    };
  }
  if (pideDatosPersonales(texto)) {
    return {
      pose: 'piensa',
      texto: [
        'Yo solo enseño a usar la app: no veo ni busco datos de tus clientes. No hace falta que me los escribas.',
        rol
          ? 'Búscalo en «Clientes»: en la ficha de cada uno están su saldo y sus datos, según tu permiso.'
          : 'Entra con tu usuario y búscalo en «Clientes».',
      ],
      ir: rol ? { ruta: '/clientes', texto: 'Ir a Clientes' } : undefined,
    };
  }
  const decision = decidir(buscar(texto, { rol, articulos }));
  const duda = soloPalabrasConocidas(texto, articulos);
  if (decision.tipo === 'claro') {
    return { pose: 'explica', articulo: decision.opciones[0].articulo.id, duda };
  }
  if (decision.tipo === 'ambiguo') {
    return {
      pose: 'piensa',
      texto: ['No estoy seguro. ¿Te refieres a…?'],
      opciones: decision.opciones.map((r) => r.articulo.id),
      contacto: true,
      duda,
    };
  }
  return {
    pose: 'piensa',
    texto: ['No sé responder eso todavía. Prueba con otras palabras o escríbele al equipo.'],
    contacto: true,
    duda,
  };
}

/** Tema de la pantalla en la que está la persona. */
export function temaDe(ruta: string, rol: Rol | null): Tema {
  if (ruta === '/planes' || ruta === '/plan') return 'plan';
  if (!rol) return 'empezar';
  if (ruta === '/') return rol === 'cobrador' ? 'cobros' : 'empezar';
  if (/^\/clientes\/(?!nuevo)./.test(ruta)) return 'creditos';
  const primero = ruta.split('/')[1] ?? '';
  const temas: Record<string, Tema> = {
    cobros: 'cobros',
    caja: 'caja',
    clientes: 'clientes',
    mapa: 'clientes',
    gastos: 'gastos',
    verificacion: 'verificacion',
    reportes: 'reportes',
    configuracion: 'configuracion',
  };
  return temas[primero] ?? 'empezar';
}

/** Cuatro preguntas para empezar: primero las de esta pantalla. */
export function sugeridas(ruta: string, { rol, articulos }: Entorno): Articulo[] {
  const tema = temaDe(ruta, rol);
  const orden: Tema[] = [tema, 'empezar', 'cobros', 'sin-senal', 'seguridad'];
  const peso = (a: Articulo) => {
    const i = orden.indexOf(a.tema);
    return i < 0 ? orden.length : i;
  };
  return visiblesPara(articulos, rol)
    .sort((a, b) => peso(a) - peso(b))
    .slice(0, 4);
}
