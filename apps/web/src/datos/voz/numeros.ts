/** Montos como se dicen en Colombia: «5.000», «cinco mil», «50 lucas», «un millón doscientos». */

const UNIDADES: Record<string, number> = {
  un: 1,
  uno: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
};
const COMPUESTOS: Record<string, number> = {
  cero: 0,
  diez: 10,
  once: 11,
  doce: 12,
  trece: 13,
  catorce: 14,
  quince: 15,
  dieciseis: 16,
  diecisiete: 17,
  dieciocho: 18,
  diecinueve: 19,
  veinte: 20,
  veintiuno: 21,
  veintiun: 21,
  veintiuna: 21,
  veintidos: 22,
  veintitres: 23,
  veinticuatro: 24,
  veinticinco: 25,
  veintiseis: 26,
  veintisiete: 27,
  veintiocho: 28,
  veintinueve: 29,
};
const DECENAS: Record<string, number> = {
  treinta: 30,
  cuarenta: 40,
  cincuenta: 50,
  sesenta: 60,
  setenta: 70,
  ochenta: 80,
  noventa: 90,
};
const CENTENAS: Record<string, number> = {
  cien: 100,
  ciento: 100,
  doscientos: 200,
  trescientos: 300,
  cuatrocientos: 400,
  quinientos: 500,
  seiscientos: 600,
  setecientos: 700,
  ochocientos: 800,
  novecientos: 900,
};
const MILLON = new Set(['millon', 'millones', 'palo', 'palos']);
const LUCAS = new Set(['lucas', 'luca', 'lukas', 'k', 'barras']);

export interface Numero {
  valor: number;
  /** Posición del primer token y la siguiente al último. */
  desde: number;
  hasta: number;
  /** Trae «mil», «millón» o «lucas»: es claramente dinero. */
  multiplicado: boolean;
  /** «un millón doscientos» se entiende como 1.200.000. */
  interpretado: boolean;
}

const esDigitos = (t: string) => /^\d+$/.test(t);
const esPalabra = (t: string | undefined) =>
  t !== undefined && (t in UNIDADES || t in COMPUESTOS || t in DECENAS || t in CENTENAS);
const multiplica = (t: string | undefined) =>
  t === 'mil' || (t !== undefined && (MILLON.has(t) || LUCAS.has(t)));

function puedeEmpezar(tokens: readonly string[], i: number): boolean {
  const t = tokens[i]!;
  if (t === 'un' || t === 'una' || t === 'uno') return multiplica(tokens[i + 1]);
  if (t === 'medio') return MILLON.has(tokens[i + 1] ?? '');
  return esDigitos(t) || esPalabra(t) || t === 'mil';
}

function sigueMil(tokens: readonly string[], i: number): boolean {
  let k = i;
  while (esPalabra(tokens[k]) || tokens[k] === 'y') k += 1;
  return tokens[k] === 'mil';
}

/** Lee un número a partir de `i`, respetando la gramática: dos montos seguidos no se suman. */
function leer(tokens: readonly string[], i: number): Numero {
  let total = 0;
  let grupo = 0;
  let conMil = false;
  let conMillon = false;
  let multiplicado = false;
  let lucas = false;
  let j = i;
  for (; j < tokens.length; j += 1) {
    const t = tokens[j]!;
    const sig = tokens[j + 1];
    // «cinco mil diez mil» son dos montos: tras un «mil» no empieza otro grupo de miles.
    if (conMil && grupo === 0 && esPalabra(t) && sigueMil(tokens, j)) break;
    if (esDigitos(t)) {
      if (grupo !== 0) break;
      grupo = Number(t);
    } else if (t in CENTENAS) {
      if (grupo !== 0) break;
      grupo = CENTENAS[t]!;
    } else if (t in DECENAS || t in COMPUESTOS) {
      if (grupo % 100 !== 0) break;
      grupo += DECENAS[t] ?? COMPUESTOS[t]!;
    } else if (t in UNIDADES) {
      const resto = grupo % 100;
      if (grupo % 10 !== 0 || (resto > 0 && resto < 20)) break;
      grupo += UNIDADES[t]!;
    } else if (t === 'mil') {
      if (conMil || grupo >= 1000) break;
      total += (grupo || 1) * 1000;
      grupo = 0;
      conMil = true;
      multiplicado = true;
    } else if (MILLON.has(t)) {
      if (conMillon || conMil || grupo >= 1000) break;
      total += (grupo || 1) * 1_000_000;
      grupo = 0;
      conMillon = true;
      multiplicado = true;
    } else if (LUCAS.has(t)) {
      if (conMil || conMillon || (total === 0 && grupo === 0)) break;
      lucas = true;
      multiplicado = true;
      j += 1;
      break;
    } else if (t === 'medio' && MILLON.has(sig ?? '')) {
      total += 500_000;
      conMillon = true;
      multiplicado = true;
      j += 2;
      break;
    } else if (t === 'y' && sig === 'medio' && conMillon && !conMil && grupo === 0) {
      total += 500_000;
      j += 2;
      break;
    } else if (t === 'y' && (esPalabra(sig) || (sig !== undefined && esDigitos(sig)))) {
      // «treinta y cinco»; entre dos montos («cinco mil y diez mil») corta.
      if (!(grupo >= 20 && grupo % 10 === 0)) break;
    } else break;
  }
  let interpretado = false;
  let valor = total + grupo;
  if (lucas) valor *= 1000;
  else if (conMillon && !conMil && grupo > 0 && grupo < 1000) {
    valor = total + grupo * 1000;
    interpretado = true;
  }
  return { valor, desde: i, hasta: Math.max(j, i + 1), multiplicado, interpretado };
}

export function buscarNumeros(tokens: readonly string[]): Numero[] {
  const salida: Numero[] = [];
  for (let i = 0; i < tokens.length;) {
    if (!puedeEmpezar(tokens, i)) {
      i += 1;
      continue;
    }
    const n = leer(tokens, i);
    salida.push(n);
    i = n.hasta;
  }
  return salida;
}
