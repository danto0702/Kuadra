/**
 * Buscador de la ayuda: puro y sin red. Entiende tildes, plurales, conjugaciones frecuentes,
 * sinónimos de la calle y errores de tecleo. No guarda ni envía lo que se escribe.
 */
import type { Articulo, RolAyuda } from './tipos';
import type { Rol } from '../datos/tipos';

export interface Resultado {
  articulo: Articulo;
  /** De 0 a 1: cuánto de la pregunta quedó cubierto. */
  puntaje: number;
}

export interface OpcionesBusqueda {
  /** Sin sesión: `null`, y solo se ven los artículos públicos. */
  rol: Rol | null;
  articulos: Articulo[];
}

export type Decision =
  | { tipo: 'claro'; opciones: [Resultado] }
  | { tipo: 'ambiguo'; opciones: Resultado[] }
  | { tipo: 'nada'; opciones: Resultado[] };

const MINIMO = 0.45;
const CLARO = 0.62;
const VENTAJA = 0.07;

export function visiblesPara(articulos: Articulo[], rol: Rol | null): Articulo[] {
  return articulos.filter((a) =>
    rol === null ? !!a.publico : !a.roles || a.roles.includes(rol as RolAyuda),
  );
}

export function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Expresiones de varias palabras que valen por una. */
const FRASES: Array<[RegExp, string]> = [
  [
    /\b(sin|no hay|no tengo|se fue la|se me fue la)\s+(internet|datos|senal|conexion|red|wifi)\b/g,
    ' sinsenal ',
  ],
  [/\b(modo avion|offline|fuera de linea)\b/g, ' sinsenal '],
  // «No puedo cobrar» es otra pregunta que «cómo cobro»: el «no puedo» tiene que contar.
  [
    /\bno (me |nos |se |lo |la )?(puedo|puede|pueden|podemos|deja|dejan|dejo|permite)\b/g,
    ' nopuedo ',
  ],
  [/\b(echar|echo) (para )?atras\b/g, ' deshacer '],
];

const VACIAS = new Set(
  (
    'a al algo aplicacion app asi ayuda ayudar ayudame como con cual cuales cuando de del desde donde e el ella ' +
    'en es esa ese eso esta este esto estoy favor ha hace hacer hago hay la las le les lo los me mi mis muy ' +
    'necesito no o para pero por porfa porfavor porque puede pueden puedo que queria quien quiero se ser si sin ' +
    'son su sus te tengo tiene tu un una uno unos vez veo ver y ya yo kuadra saber sirve ' +
    'poner pongo pone puse'
  ).split(' '),
);

const SUFIJOS = [
  'aciones',
  'acion',
  'iendo',
  'ando',
  'eron',
  'aron',
  'ieron',
  'adas',
  'ados',
  'idas',
  'idos',
  'aste',
  'iste',
  'amos',
  'emos',
  'imos',
  'ada',
  'ado',
  'ida',
  'ido',
  'an',
  'en',
  'as',
  'es',
  'os',
  'ar',
  'er',
  'ir',
  'a',
  'e',
  'o',
  's',
];

/** Raíz ligera: «cobro», «cobrar», «cobré» y «cobrarle» terminan igual. */
export function raiz(palabra: string): string {
  if (palabra.length <= 3) return palabra;
  let p = palabra.replace(/^(.{2,}[aei]r)(me|te|se|lo|la|le|los|las|les|nos)$/, '$1');
  const sufijo = SUFIJOS.find((s) => p.endsWith(s) && p.length - s.length >= 3);
  if (sufijo) p = p.slice(0, -sufijo.length);
  // «pagué» y «pagar», «verifiqué» y «verificar», «empecé» y «empezar».
  // «cambio/cambiar» y «perdí/perder» sin la i final.
  return p
    .replace(/^(.{3,})i$/, '$1')
    .replace(/gu$/, 'g')
    .replace(/qu$/, 'c')
    .replace(/z$/, 'c');
}

const SINONIMOS = [
  'dinero plata efectivo billete',
  'pin clave contrasena password',
  'telefono celular movil cel',
  'credito fiado fiar prestamo prestar presto',
  'deshacer borrar anular eliminar quitar reversar deshago deshice borre equivocado equivocacion equivoque',
  'cobrar cobro cobre recaudar',
  'crear agregar anadir registrar meter anotar',
  'entrar ingresar loguear',
  'comprobante recibo voucher',
  'foto imagen fotografia',
  'cliente deudor',
  'pagar pago abonar abono',
  'verificar aprobar',
  'cerrar cierre cierro',
  'mora atraso atrasado moroso',
  'exportar descargar bajar',
  'reporte informe indicador',
  'enviar mandar compartir envio',
  'whatsapp wasap guasap watsap wpp',
  'empresa negocio',
  'mapa ubicacion',
  'plan suscripcion mensualidad',
  // «sin internet» y parecidas llegan por FRASES: «pagar por internet» no es estar sin señal.
  'sinsenal offline',
  'olvidar olvide olvido',
].map((g) => g.split(' '));

const CANONICA = new Map<string, string>();
for (const grupo of SINONIMOS) {
  const base = raiz(grupo[0]!);
  for (const palabra of grupo) CANONICA.set(raiz(palabra), base);
}

const canonica = (palabra: string) => CANONICA.get(raiz(palabra)) ?? raiz(palabra);

function palabras(texto: string): string[] {
  let t = ` ${normalizar(texto)} `;
  for (const [patron, por] of FRASES) t = t.replace(patron, por);
  return t.split(' ').filter((p) => p && !VACIAS.has(p));
}

/** Distancia de edición (con letras intercambiadas); corta al pasar de `max`. */
function distancia(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previa: number[] = [];
  let fila = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const nueva = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const costo = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(fila[j]! + 1, nueva[j - 1]! + 1, fila[j - 1]! + costo);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, previa[j - 2]! + 1);
      }
      nueva.push(d);
    }
    if (Math.min(...nueva) > max) return max + 1;
    previa = fila;
    fila = nueva;
  }
  return fila[b.length]!;
}

interface Ficha {
  articulo: Articulo;
  /** Pregunta y variantes, cada una como conjunto. */
  frases: Array<Set<string>>;
  cuerpo: Set<string>;
}

interface Indice {
  fichas: Ficha[];
  /** En cuántos artículos aparece cada raíz. */
  frecuencia: Map<string, number>;
  /** Palabra escrita → raíz, para corregir errores de tecleo. */
  vocabulario: Map<string, string>;
}

const indices = new WeakMap<Articulo[], Indice>();

function indexar(articulos: Articulo[]): Indice {
  const guardado = indices.get(articulos);
  if (guardado) return guardado;
  const vocabulario = new Map<string, string>();
  const anotar = (texto: string) => {
    const lista = palabras(texto);
    for (const p of lista) vocabulario.set(p, canonica(p));
    return new Set(lista.map(canonica));
  };
  for (const grupo of SINONIMOS) for (const p of grupo) vocabulario.set(p, canonica(p));
  const frecuencia = new Map<string, number>();
  const fichas = articulos.map((articulo): Ficha => {
    const frases = [articulo.pregunta, ...articulo.variantes].map(anotar);
    const cuerpo = anotar(
      [...articulo.respuesta, ...(articulo.pasos ?? []), articulo.aviso ?? ''].join(' '),
    );
    for (const t of new Set([...frases.flatMap((f) => [...f]), ...cuerpo])) {
      frecuencia.set(t, (frecuencia.get(t) ?? 0) + 1);
    }
    return { articulo, frases, cuerpo };
  });
  const indice = { fichas, frecuencia, vocabulario };
  indices.set(articulos, indice);
  return indice;
}

interface Termino {
  /** Raíces que valen para esta palabra, con la confianza en cada una. */
  raices: Map<string, number>;
  peso: number;
}

function terminos(texto: string, { frecuencia, vocabulario, fichas }: Indice): Termino[] {
  const n = fichas.length;
  const peso = (df: number) => Math.log(1 + n / Math.max(df, 0.5));
  return [...new Set(palabras(texto))].map((p): Termino => {
    const r = canonica(p);
    if (frecuencia.has(r)) return { raices: new Map([[r, 1]]), peso: peso(frecuencia.get(r)!) };
    const max = p.length >= 8 ? 2 : p.length >= 4 ? 1 : 0;
    const raices = new Map<string, number>();
    let df = 0;
    if (max > 0) {
      let mejor = max + 1;
      for (const [escrita, destino] of vocabulario) {
        if (!frecuencia.has(destino)) continue;
        const d = distancia(p, escrita, mejor > max ? max : mejor);
        if (d > max || d > mejor) continue;
        if (d < mejor) {
          mejor = d;
          raices.clear();
          df = 0;
        }
        raices.set(destino, d === 1 ? 0.85 : 0.7);
        df = Math.max(df, frecuencia.get(destino)!);
      }
    }
    // Una palabra que la ayuda no conoce pesa mucho: es la señal de que no sabe.
    return { raices, peso: peso(df) };
  });
}

function confianzaEn(t: Termino, campo: Set<string>): number {
  let mejor = 0;
  for (const [r, c] of t.raices) if (c > mejor && campo.has(r)) mejor = c;
  return mejor;
}

export function buscar(texto: string, { rol, articulos }: OpcionesBusqueda): Resultado[] {
  const indice = indexar(articulos);
  const consulta = terminos(texto, indice);
  if (consulta.length === 0) return [];
  const total = consulta.reduce((s, t) => s + t.peso, 0);
  const visibles = new Set(visiblesPara(articulos, rol));
  const resultados: Resultado[] = [];
  for (const { articulo, frases, cuerpo } of indice.fichas) {
    if (!visibles.has(articulo)) continue;
    let cubierto = 0;
    for (const t of consulta) {
      const [pregunta, ...variantes] = frases;
      cubierto +=
        t.peso *
        Math.max(
          confianzaEn(t, pregunta!),
          0.9 * Math.max(0, ...variantes.map((v) => confianzaEn(t, v))),
          0.4 * confianzaEn(t, cuerpo),
        );
    }
    if (cubierto === 0) continue;
    // Entre dos que cubren lo mismo, gana la que pregunta justo eso y no más.
    const precision = Math.max(
      0,
      ...frases.map((f) =>
        f.size === 0
          ? 0
          : [...f].filter((r) => consulta.some((t) => t.raices.has(r))).length / f.size,
      ),
    );
    resultados.push({ articulo, puntaje: 0.8 * (cubierto / total) + 0.2 * precision });
  }
  return resultados.sort((a, b) => b.puntaje - a.puntaje);
}

/** Qué hacer con los resultados: mejor decir que no sabe que responder otra cosa. */
export function decidir(resultados: Resultado[]): Decision {
  const [primero, segundo] = resultados;
  if (!primero || primero.puntaje < MINIMO) return { tipo: 'nada', opciones: [] };
  if (primero.puntaje >= CLARO && (!segundo || primero.puntaje - segundo.puntaje >= VENTAJA)) {
    return { tipo: 'claro', opciones: [primero] };
  }
  return {
    tipo: 'ambiguo',
    opciones: resultados.filter((r) => r.puntaje >= MINIMO).slice(0, 3),
  };
}

/**
 * La duda sin nada que la ayuda no reconozca (nombres, números, direcciones), para poder
 * llevarla a un mensaje de WhatsApp.
 */
export function soloPalabrasConocidas(texto: string, articulos: Articulo[]): string {
  const { vocabulario } = indexar(articulos);
  const limpio = texto
    .replace(/\S+@\S+/g, '…')
    .split(/\s+/)
    .map((p) => {
      const n = normalizar(p);
      if (!n) return '';
      const conocida = n
        .split(' ')
        .every((x) => !/\d/.test(x) && (VACIAS.has(x) || vocabulario.has(x)));
      return conocida ? p : '…';
    })
    .filter(Boolean)
    .join(' ')
    .replace(/…( …)+/g, '…');
  return limpio.slice(0, 200);
}
