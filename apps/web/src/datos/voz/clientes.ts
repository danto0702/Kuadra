/** A qué cliente de la ruta se refiere lo dicho. Tolera errores de oído y nunca adivina entre parecidos. */
import { normalizar } from '../normalizar';

export interface ClienteVoz {
  id: string;
  nombre: string;
  apodo?: string | null;
  direccion?: string | null;
}

export type Certeza = 'seguro' | 'dudoso' | 'varios' | 'ninguno';

export interface Coincidencia {
  certeza: Certeza;
  candidatos: ClienteVoz[];
  /** Lo que sonó a nombre, para prellenar el buscador. */
  dicho: string;
  /** Posiciones de los tokens que coinciden con el cliente (o sonaron a nombre). */
  usados: number[];
}

export const TRATAMIENTOS = new Set([
  'senora',
  'senor',
  'senorita',
  'sra',
  'sr',
  'don',
  'dona',
  'vecina',
  'vecino',
  'profe',
  'caserita',
  'casero',
]);

const RELLENO = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y']);

/** Palabras de negocio: acompañan un apodo pero solas no identifican a nadie. */
const GENERICAS = new Set([
  'tienda',
  'panaderia',
  'local',
  'negocio',
  'minimercado',
  'miscelanea',
  'drogueria',
  'carniceria',
  'papeleria',
  'ferreteria',
  'supermercado',
  'distribuidora',
  'restaurante',
  'cafeteria',
  'peluqueria',
  'salon',
  'ficticia',
  'ficticio',
]);

/** Cómo suena: sin h muda, b=v, s=z=c suave, ll=y, letras dobles una sola. */
export function clave(palabra: string): string {
  return palabra
    .replace(/ch/g, 'C')
    .replace(/h/g, '')
    .replace(/C/g, 'ch')
    .replace(/qu(?=[ei])/g, 'k')
    .replace(/gu(?=[ei])/g, 'g')
    .replace(/c(?=[ei])/g, 's')
    .replace(/c(?!h)/g, 'k')
    .replace(/q/g, 'k')
    .replace(/g(?=[ei])/g, 'j')
    .replace(/v/g, 'b')
    .replace(/z/g, 's')
    .replace(/x/g, 'ks')
    .replace(/ll/g, 'y')
    .replace(/y$/g, 'i')
    .replace(/(.)\1+/g, '$1');
}

function distancia(a: string, b: string): number {
  let fila = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const sig = [i];
    for (let j = 1; j <= b.length; j += 1) {
      sig[j] = Math.min(
        fila[j]! + 1,
        sig[j - 1]! + 1,
        fila[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    fila = sig;
  }
  return fila[b.length]!;
}

/** 1 = suenan igual; 0 = no se parecen; en medio, una o dos letras cambiadas. */
export function parecido(a: string, b: string): number {
  const x = clave(a);
  const y = clave(b);
  if (x === y) return 1;
  const corta = Math.min(x.length, y.length);
  if (corta < 4) return 0;
  const d = distancia(x, y);
  const larga = Math.max(x.length, y.length);
  return d <= (corta >= 7 ? 2 : 1) ? 1 - d / larga : 0;
}

const tokensDe = (c: ClienteVoz) =>
  normalizar(`${c.nombre} ${c.apodo ?? ''}`)
    .split(' ')
    .filter((t) => t && !RELLENO.has(t) && !TRATAMIENTOS.has(t));

/**
 * `tokens` es la frase normalizada; `libres` dice qué posiciones pueden ser parte de un nombre
 * (no son verbos, montos, fechas ni métodos de pago).
 */
export function emparejar(
  tokens: readonly string[],
  libres: readonly boolean[],
  clientes: readonly ClienteVoz[],
): Coincidencia {
  const posiciones = tokens
    .map((t, i) => ({ t, i }))
    .filter(
      ({ t, i }) =>
        libres[i] && (t.length > 1 || /\d/.test(t)) && !RELLENO.has(t) && !TRATAMIENTOS.has(t),
    );

  const puntuados = clientes
    .map((c) => {
      const propios = tokensDe(c);
      const usados: number[] = [];
      let puntos = 0;
      let exactos = 0;
      let fuertes = 0;
      let numeros = 0;
      const gastados = new Set<number>();
      for (const { t, i } of posiciones) {
        let mejor = 0;
        let cual = -1;
        propios.forEach((p, k) => {
          const s = gastados.has(k) ? 0 : parecido(t, p);
          if (s > mejor) [mejor, cual] = [s, k];
        });
        if (cual < 0) continue;
        gastados.add(cual);
        usados.push(i);
        puntos += mejor;
        if (mejor === 1) exactos += 1;
        if (/^\d+$/.test(t)) numeros += 1;
        else if (!GENERICAS.has(t)) fuertes += 1;
      }
      // «Tienda 24»: una palabra de negocio con su número sí identifica.
      const identifica = fuertes > 0 || (numeros > 0 && usados.length > numeros);
      return { c, usados, puntos, exactos, identifica };
    })
    .filter((x) => x.identifica);

  const honorifico = tokens.findIndex((t) => TRATAMIENTOS.has(t));
  if (puntuados.length === 0) {
    const desde = honorifico >= 0 ? honorifico + 1 : 0;
    const sueltos = posiciones.filter((p) => p.i >= desde).slice(0, 3);
    return {
      certeza: 'ninguno',
      candidatos: [],
      dicho: sueltos.map((p) => p.t).join(' '),
      usados: sueltos.map((p) => p.i),
    };
  }

  const maximo = Math.max(...puntuados.map((x) => x.usados.length));
  const mejores = puntuados
    .filter((x) => x.usados.length === maximo)
    .sort((a, b) => b.puntos - a.puntos || a.c.nombre.localeCompare(b.c.nombre, 'es'));
  const primero = mejores[0]!;
  // Palabras pegadas al nombre que no coinciden: «Ana Pérez» cuando solo existe «Ana Díaz».
  const sobran = posiciones.filter(
    (p) =>
      !primero.usados.includes(p.i) &&
      (primero.usados.includes(p.i - 1) || primero.usados.includes(p.i + 1)),
  );
  const usados = [...primero.usados, ...sobran.map((p) => p.i)].sort((a, b) => a - b);
  return {
    certeza:
      mejores.length > 1
        ? 'varios'
        : primero.exactos < primero.usados.length || sobran.length > 0
          ? 'dudoso'
          : 'seguro',
    candidatos: mejores.slice(0, 8).map((x) => x.c),
    dicho: usados.map((i) => tokens[i]).join(' '),
    usados: primero.usados,
  };
}
