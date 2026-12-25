/**
 * Frase dicha o escrita -> intención. Pura y determinista, sin IA ni servidor.
 * Regla de oro: ante una negación, un futuro, un condicional o lo que otro contó, NO hay cobro.
 */
import { diaSemana, sumarDias, ultimoDiaMes, crearFecha } from '@kuadra/dominio';
import type { TipoNovedad } from '../tipos';
import { TRATAMIENTOS, emparejar } from './clientes';
import type { ClienteVoz, Coincidencia } from './clientes';
import { buscarNumeros } from './numeros';
import type { Numero } from './numeros';

export interface ContextoFrase {
  clientes: readonly ClienteVoz[];
  /** Fecha de hoy en Bogotá ('YYYY-MM-DD'). */
  hoy: string;
  /** Bancos y billeteras configurados por la empresa. */
  bancos?: readonly string[];
}

export type MetodoDicho = 'efectivo' | 'digital' | 'mixto';

export interface Monto {
  /** null: falta, es inválido o hay que elegir entre `opciones`. */
  monto: number | null;
  opciones: number[];
  avisos: AvisoVoz[];
}

export type CodigoAviso =
  'monto_bajo' | 'monto_invalido' | 'varios_montos' | 'monto_interpretado' | 'fecha_pasada';

export interface AvisoVoz {
  codigo: CodigoAviso;
  texto: string;
}

export type Intencion =
  | ({ tipo: 'pago'; cliente: Coincidencia; metodo: MetodoDicho; banco: string } & Monto)
  | {
      tipo: 'novedad';
      cliente: Coincidencia;
      novedad: TipoNovedad;
      fechaPromesa: string | null;
      nota: string;
    }
  | ({ tipo: 'gasto'; categoria: string; nota: string } & Monto)
  | { tipo: 'no_entendido'; motivo: string };

export const MONTO_BAJO = 1000;

const EJEMPLO = 'Prueba con «Ana Díaz pagó 5.000» o «gasté 10.000 en gasolina».';

const no = (motivo: string): Intencion => ({ tipo: 'no_entendido', motivo });

// ------------------------------------------------------------------ preparación
interface Frase {
  /** Palabras sin tildes. */
  t: string[];
  /** La frase sin tildes, con un espacio a cada lado. */
  s: string;
  /** Las mismas palabras, con tildes. */
  crudas: string[];
  invalido: boolean;
}

const sinTildes = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function preparar(frase: string): Frase {
  let c = frase.normalize('NFC').toLowerCase();
  let invalido = /(^|\s)(-|menos )\s*\$?\s*\d/.test(c);
  c = c.replace(/bre[\s-]b\b/g, 'breb').replace(/\$/g, ' ');
  // «5.000», «5 000», «20,000», «1.200.000».
  c = c.replace(/(?<![\d.,])\d{1,3}(?:[., ]\d{3})+(?!\d)/g, (m) => m.replace(/\D/g, ''));
  if (/\d[.,]\d/.test(c)) {
    invalido = true;
    c = c.replace(/\d+[.,]\d+/g, ' ');
  }
  c = c.replace(/(\d)([a-zñ])/g, '$1 $2').replace(/[^a-z0-9áéíóúüñ]+/g, ' ');
  // La mañana de hoy no es «mañana», y «no más» después de un valor no niega.
  c = ` ${c.trim()} `
    .replace(/ (esta|en la|por la|de la) mañana(?= )/g, ' temprano')
    .replace(/(\d|mil|lucas|pesos) (no más|nomás|no mas|nomas)(?= )/g, '$1');
  const crudas = c.trim().split(/\s+/).filter(Boolean);
  const t = crudas.map(sinTildes);
  return { t, crudas, s: ` ${t.join(' ')} `, invalido };
}

const hay = (f: Frase, expresion: string) => new RegExp(` (?:${expresion})(?= )`).test(f.s);

// --------------------------------------------------------------------- señales
const NEGACION = 'no|nunca|tampoco|ni|sin|nada|jamas|ningun|ninguna|ninguno|nadie';
const FUTURO =
  'va a|van a|voy a|vaya a|vamos a|iba a|pagar|abonar|cancelar|consignar|transferir|pagara|pagare|' +
  'pagaran|pagaremos|abonara|abonaran|cancelara|cancelaran|dara|daran|entregara|consignara|' +
  'transferira|mandara|enviara|mañana|manana|luego|despues|proximo|proxima|la otra semana|' +
  'que viene|mas tarde|promete|prometio|promesa|quedo de|quedo en|queda de|queda en|paga|pagan|' +
  'abona|cancela|pasa a|tiene que|hay que';
const CONDICIONAL =
  'si|cuando|apenas|en caso|pagaria|pagarian|abonaria|cancelaria|daria|pague|paguen|pagase|abone|' +
  'cancele|podria|puede|pueda|pueden|quiza|quizas|tal vez|de pronto|a lo mejor|ojala|capaz|creo|' +
  'parece|supuestamente|dizque|deberia|debe pagar|falta que|pendiente|antes de|para que|quiere|' +
  'hubiera|hubieran|hubiese|hubiesen|habria|habrian|falso|mentira|mentiras|intenta|pagando|por pagar|casi|pense|pensaba|supongo|intento|trato de|devolvi|devolvio|devolver';
/** Órdenes de corregir lo ya guardado: por voz no se hacen, y no son un cobro. */
const ORDEN =
  'borra|borrar|borre|anula|anular|anule|deshacer|deshaz|elimina|eliminar|quita|quitar|corrige|corregir';
const CONTADO = 'dice|dijo|dicen|dijeron|asegura|afirma|segun|me contaron|me conto|aviso que';
const PAGADO =
  'pago|pagaron|abono|abonaron|cancelo|cancelaron|entrego|consigno|transfirio|deposito|dio|' +
  'me mando|me envio|me paso|me giro|le recibi|recibi|pagado|abonado|cancelado|' +
  'me hizo un abono|me hizo un pago|me hizo una transferencia|hizo un abono';

/** «sí» con tilde afirma; sin tilde puede ser un condicional. */
const condicional = (f: Frase) =>
  hay(
    { ...f, s: ` ${f.t.map((w, i) => (f.crudas[i] === 'sí' ? '' : w)).join(' ')} ` },
    CONDICIONAL,
  );

// ---------------------------------------------------------------------- fechas
const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];
const ANTES_DE_DIA = new Set(['el', 'este', 'proximo', 'dia']);

/** ¿El número que empieza en `i` es un día («el 30») y no plata? */
function esDiaDelMes(t: readonly string[], n: Numero): boolean {
  const previo = t[n.desde - 1];
  return (previo === 'el' || previo === 'dia') && !n.multiplicado && n.valor >= 1 && n.valor <= 31;
}

/** Fecha futura de una promesa. null si no se dijo o no es exacta. */
function fechaPromesa(f: Frase, numeros: readonly Numero[], hoy: string): string | null {
  const { t } = f;
  const fechas = new Set<string>();
  const [anio, mes, dia] = hoy.split('-').map(Number) as [number, number, number];
  if (hay(f, 'pasado mañana|pasado manana')) fechas.add(sumarDias(hoy, 2));
  else if (hay(f, 'mañana|manana')) fechas.add(sumarDias(hoy, 1));
  t.forEach((w, i) => {
    const d = DIAS.indexOf(w);
    if (d >= 0 && ANTES_DE_DIA.has(t[i - 1] ?? '')) {
      fechas.add(sumarDias(hoy, (d - diaSemana(hoy) + 7) % 7 || 7));
    }
  });
  for (const n of numeros) {
    if (t[n.desde - 1] === 'en' && (t[n.hasta] === 'dias' || t[n.hasta] === 'dia')) {
      // «En ocho días» o «en quince» no son exactos al hablar: se pregunta.
      if (n.valor >= 1 && n.valor <= 60 && n.valor !== 8 && n.valor !== 15) {
        fechas.add(sumarDias(hoy, n.valor));
      }
      continue;
    }
    if (!esDiaDelMes(t, n)) continue;
    const nombrado = t[n.hasta] === 'de' ? MESES.indexOf(t[n.hasta + 1] ?? '') : -1;
    if (nombrado >= 0) {
      const a = nombrado + 1 < mes || (nombrado + 1 === mes && n.valor < dia) ? anio + 1 : anio;
      if (n.valor <= ultimoDiaMes(a, nombrado + 1))
        fechas.add(crearFecha(a, nombrado + 1, n.valor));
      continue;
    }
    for (let k = 0; k < 3; k += 1) {
      const a = anio + Math.floor((mes - 1 + k) / 12);
      const m = ((mes - 1 + k) % 12) + 1;
      if (n.valor > ultimoDiaMes(a, m)) continue;
      const fecha = crearFecha(a, m, n.valor);
      if (fecha > hoy) {
        fechas.add(fecha);
        break;
      }
    }
  }
  if (hay(f, 'fin de mes|final de mes|fin del mes')) {
    fechas.add(crearFecha(anio, mes, ultimoDiaMes(anio, mes)));
  }
  if (fechas.size === 0 && hay(f, 'hoy')) fechas.add(hoy);
  return fechas.size === 1 ? [...fechas][0]! : null;
}

/** Palabra con la que se dijo que el pago fue otro día. */
function diaPasado(f: Frase, numeros: readonly Numero[]): string | null {
  const directo =
    /(?:^| )(anteayer|antier|ayer|anoche|el otro dia|la vez pasada|el fin de semana|la semana pasada|el mes pasado|hace \S+ (?:dias|semanas))(?= )/.exec(
      f.s,
    );
  if (directo) return directo[1]!;
  const dia = f.t.find((w, i) => DIAS.includes(w) && ANTES_DE_DIA.has(f.t[i - 1] ?? ''));
  if (dia) return `el ${dia}`;
  const n = numeros.find((x) => esDiaDelMes(f.t, x));
  return n ? `el ${n.valor}` : null;
}

// ---------------------------------------------------------------------- montos
const NO_ES_PLATA = new Set([
  'dias',
  'dia',
  'cuotas',
  'cuota',
  'creditos',
  'credito',
  'minutos',
  'horas',
  'meses',
  'semanas',
  'semana',
]);

function numerosDePlata(f: Frase, numeros: readonly Numero[]): Numero[] {
  return numeros.filter(
    (n) =>
      !esDiaDelMes(f.t, n) &&
      !NO_ES_PLATA.has(f.t[n.hasta] ?? '') &&
      !(
        ['cuota', 'numero', 'referencia', 'ref'].includes(f.t[n.desde - 1] ?? '') && n.valor < 1000
      ),
  );
}

const CORRECCION = ['no', 'perdon', 'digo', 'mejor', 'corrijo', 'quise decir', 'o sea', 'no mejor'];

/** «cinco mil, no, diez mil»: posiciones de la palabra con la que se corrige. */
function correcciones(f: Frase, plata: readonly Numero[]): Set<number> {
  const salida = new Set<number>();
  for (let k = 1; k < plata.length; k += 1) {
    const [desde, hasta] = [plata[k - 1]!.hasta, plata[k]!.desde];
    const medio = f.t
      .slice(desde, hasta)
      .filter((w) => w !== 'pesos' && w !== 'fueron' && w !== 'son')
      .join(' ');
    if (CORRECCION.includes(medio)) for (let i = desde; i < hasta; i += 1) salida.add(i);
  }
  return salida;
}

const pesosHumano = (n: number) => `$ ${n.toLocaleString('es-CO')}`;

/** «mil quinientos millones»: quedó un multiplicador suelto, así que el valor leído no es el dicho. */
const quedaMultiplicador = (f: Frase, plata: readonly Numero[]) =>
  plata.some((n) =>
    ['mil', 'millon', 'millones', 'billon', 'billones'].includes(f.t[n.hasta] ?? ''),
  );

function leerMonto(plata: readonly Numero[], f: Frase): Monto {
  const malo: Monto = {
    monto: null,
    opciones: [],
    avisos: [
      {
        codigo: 'monto_invalido',
        texto: 'Ese valor no sirve: escribe pesos enteros mayores que cero.',
      },
    ],
  };
  if (f.invalido || quedaMultiplicador(f, plata)) return malo;
  const valores = [...new Set(plata.map((n) => n.valor))];
  if (valores.length === 0) return { monto: null, opciones: [], avisos: [] };
  const validos = valores.filter((v) => Number.isSafeInteger(v) && v > 0 && v <= 2_000_000_000);
  if (validos.length === 0) return malo;
  if (plata.length > 1) {
    return {
      monto: null,
      opciones: validos,
      avisos: [{ codigo: 'varios_montos', texto: 'Escuché más de un valor. ¿Cuál es el bueno?' }],
    };
  }
  const monto = validos[0]!;
  const avisos: AvisoVoz[] = [];
  if (monto < MONTO_BAJO) {
    avisos.push({
      codigo: 'monto_bajo',
      texto: `Entendí ${pesosHumano(monto)}, que parece muy poco. Si eran miles, corrígelo.`,
    });
  }
  if (plata[0]!.interpretado) {
    avisos.push({
      codigo: 'monto_interpretado',
      texto: `Entendí ${pesosHumano(monto)}. Revísalo.`,
    });
  }
  return { monto, opciones: [], avisos };
}

// ------------------------------------------------------------ método y gastos
const DIGITAL =
  'nequi|daviplata|breb|bancolombia|transferencia|transferido|transfirio|consigno|consignacion|' +
  'consignado|banco|cuenta|digital|qr';

function leerMetodo(f: Frase, bancos: readonly string[]): { metodo: MetodoDicho; banco: string } {
  const todos = [...bancos, 'Nequi', 'Daviplata', 'Bancolombia', 'Bre-B'];
  const banco =
    todos.find((b) => {
      const n = sinTildes(b.toLowerCase())
        .replace(/bre[\s-]b\b/g, 'breb')
        .replace(/[^a-z0-9ñ]+/g, ' ')
        .trim();
      return n !== '' && f.s.includes(` ${n} `);
    }) ?? '';
  const digital = banco !== '' || hay(f, DIGITAL);
  const efectivo = hay(f, 'efectivo|en plata|en billete|en billetes|en monedas');
  return { metodo: digital ? (efectivo ? 'mixto' : 'digital') : 'efectivo', banco };
}

const CATEGORIAS: ReadonlyArray<readonly [string, string]> = [
  ['gasolina', 'gasolina|tanquee|tanque|combustible|tanqueada|corriente para la moto'],
  ['peajes', 'peaje|peajes'],
  ['alimentacion', 'almuerzo|comida|desayuno|alimentacion|cena|refrigerio|tinto|gaseosa|agua'],
  [
    'mantenimiento',
    'mantenimiento|aceite|llanta|despinchada|despinche|taller|arreglo|reparacion|mecanico|repuesto',
  ],
];
const VERBO_GASTO = 'gaste|gastamos|gasto|compre|tanquee|eche|invertí|inverti';

// ------------------------------------------------------------------- nombres
/** Palabras que nunca forman parte de un nombre. */
const GRAMATICA = new Set(
  (
    `${NEGACION}|${FUTURO}|${CONDICIONAL}|${CONTADO}|${PAGADO}|${DIGITAL}|${VERBO_GASTO}|` +
    'me|le|lo|les|se|que|en|a|al|con|por|para|su|mi|un|una|uno|es|fue|hoy|ayer|anoche|antier|' +
    'anteayer|temprano|efectivo|plata|billete|billetes|monedas|pesos|peso|lucas|luca|barras|mil|' +
    'millon|millones|medio|y|o|pero|porque|hasta|ya|solo|sola|apenas|mas|resto|cuota|cuotas|' +
    'credito|abono|saldo|deuda|estaba|esta|estan|encontre|encontro|aparecio|aparece|cerrado|' +
    'cerrada|abrio|cerro|viajo|viaje|fue|salio|vuelve|volver|viene|semana|pasada|pasado|mes|dia|' +
    'dias|fin|final|tarde|noche|este|esta|registrar|registra|anota|anotar|apunta|novedad|gracias|' +
    'kuadra|cliente|hay|habia|contesta|contesto|pude|encontrar|queda|quedo|debe|debiendo|falta|' +
    'completo|completa|todo|toda|otra|otro|vez|nuevo|perdon|digo|mejor|corrijo|sea|son|fueron|' +
    'hizo|abrir|cuando|estuvo|llego|hace|ahora|ahorita|tambien|entonces|bueno|cambio|dejo|pidio|mudo|' +
    'anda|quiere|tiene|tenia|estaba|pregunto|llamo|va|van|voy|vaya'
  ).split('|'),
);

function nombreDe(
  f: Frase,
  numeros: readonly Numero[],
  clientes: readonly ClienteVoz[],
): Coincidencia {
  // «Tienda 24»: un número corto justo después de una palabra de nombre puede ser parte de él.
  const delNombre = (w: string, i: number) =>
    /^\d{1,3}$/.test(w) && i > 0 && !GRAMATICA.has(f.t[i - 1]!) && !/^\d+$/.test(f.t[i - 1]!);
  const libres = f.t.map(
    (w, i) =>
      !GRAMATICA.has(w) &&
      (delNombre(w, i) ||
        (!/^\d+$/.test(w) && !numeros.some((n) => i >= n.desde && i < n.hasta))) &&
      // «el domingo» es una fecha; «don Domingo», un nombre.
      !(DIAS.includes(w) && ANTES_DE_DIA.has(f.t[i - 1] ?? '')) &&
      !(MESES.includes(w) && f.t[i - 1] === 'de' && /^\d+$/.test(f.t[i - 2] ?? '')),
  );
  return emparejar(f.t, libres, clientes);
}

/** Lo que se dijo sin el nombre ni los tratamientos: nota de una novedad «otro». */
function notaDe(f: Frase, cliente: Coincidencia): string {
  const usados = new Set(cliente.usados);
  const palabras = f.crudas.filter((_, i) => {
    const w = f.t[i]!;
    if (usados.has(i) || TRATAMIENTOS.has(w)) return false;
    // El artículo de «la señora Ana».
    return !(
      (w === 'la' || w === 'el') &&
      (TRATAMIENTOS.has(f.t[i + 1] ?? '') || usados.has(i + 1))
    );
  });
  const texto = palabras.join(' ').trim();
  return texto ? texto[0]!.toUpperCase() + texto.slice(1) : '';
}

// ------------------------------------------------------------------ intención
export function interpretar(frase: string, ctx: ContextoFrase): Intencion {
  const f = preparar(frase);
  if (f.t.length === 0) return no(`No escuché nada. ${EJEMPLO}`);
  if (hay(f, ORDEN)) {
    return no('Por voz no se borra ni se corrige. Para deshacer un cobro ve a «Cobros».');
  }
  if (frase.includes('?') || /^ (cuanto|cuantos|cuanta|quien|cual|como|donde|que) /.test(f.s)) {
    return no('Por voz solo registro: no respondo preguntas.');
  }
  const numeros = buscarNumeros(f.t);
  const cliente = nombreDe(f, numeros, ctx.clientes);
  /** Palabras que sí coincidieron con un cliente. */
  const enNombre = new Set(cliente.candidatos.length > 0 ? cliente.usados : []);
  // Un número que forma parte del nombre del cliente no es plata.
  const plata = numerosDePlata(f, numeros).filter((n) => !enNombre.has(n.desde));
  const corregido = correcciones(f, plata);
  // La negación que solo corrige un valor no niega el pago.
  const sinCorreccion: Frase = {
    ...f,
    s: ` ${f.t.map((w, i) => (corregido.has(i) ? '' : w)).join(' ')} `,
  };
  const negado = hay(sinCorreccion, NEGACION);
  const quiza = condicional(f);
  const contado = hay(f, CONTADO);
  const yoPague = f.crudas.includes('pagué');

  // --- gasto
  // El «taller» de «Taller Pepe» es un nombre, no una categoría.
  const sinNombre: Frase = {
    ...f,
    s: ` ${f.t.map((w, i) => (enNombre.has(i) ? '' : w)).join(' ')} `,
  };
  const categoria = CATEGORIAS.find(([, palabras]) => hay(sinNombre, palabras))?.[0];
  const verboGasto = hay(f, VERBO_GASTO) || yoPague || (categoria !== undefined && hay(f, 'pague'));
  const pagoDeOtro = hay(f, PAGADO) && !verboGasto && cliente.certeza !== 'ninguno';
  if (verboGasto || (categoria !== undefined && !pagoDeOtro && plata.length > 0)) {
    const dudoso = hay(f, FUTURO) || negado || contado || (quiza && !hay(f, 'pague'));
    if (dudoso) return no('Eso no suena a un gasto ya hecho. No registro nada.');
    if (categoria === undefined && plata.length === 0) return no(`¿Cuánto gastaste? ${EJEMPLO}`);
    const concepto = /(?: en | de )(.+?) $/.exec(f.s)?.[1] ?? '';
    return {
      tipo: 'gasto',
      categoria: categoria ?? 'otro',
      nota: categoria ? '' : concepto.replace(/\b\d+\b|\bmil\b|\bpesos\b/g, '').trim(),
      ...leerMonto(plata, f),
    };
  }

  // --- novedades dichas con claridad
  const promete =
    hay(
      f,
      'va a pagar|van a pagar|va a abonar|va a cancelar|paga|pagan|pagara|pagaran|abona|abonara|' +
        'cancela|cancelara|promete|prometio|quedo de|quedo en|queda de|queda en|promesa|pasa a pagar',
    ) && hay(f, 'paga|pagan|pagar|pagara|pagaran|abona|abonar|abonara|cancela|cancelar|promesa');
  const tipoClaro: TipoNovedad | null = hay(
    f,
    'cerrado|cerrada|no abrio|no ha abierto|cerro el local',
  )
    ? 'local_cerrado'
    : hay(
          f,
          'no estaba|no esta|no lo encontre|no la encontre|no encontre|no aparecio|no aparece|no habia nadie|no contesta|no contesto|no lo pude encontrar|no la pude encontrar',
        )
      ? 'no_encontrado'
      : !negado && hay(f, 'viajo|de viaje|se fue del pueblo')
        ? 'viajo'
        : null;
  const dijoNo = hay(
    f,
    'no (?:me |le |lo )?(?:pago|paga|pagan|pagaron|abono|cancelo|va a pagar|puede pagar|quiso pagar|quiere pagar|pudo pagar|va a abonar)',
  );

  const novedad = (tipo: TipoNovedad, fecha: string | null, nota: string): Intencion => ({
    tipo: 'novedad',
    cliente,
    novedad: tipo,
    fechaPromesa: fecha,
    nota,
  });

  if (promete && !dijoNo) {
    if (hay(f, PAGADO) && !negado) {
      return no('Dijiste un pago y una promesa. Regístralos por separado.');
    }
    if (quiza) return no('Suena a algo que quizá pase. Dilo como promesa: «Ana paga el viernes».');
    const valor = plata.length === 1 ? plata[0]!.valor : 0;
    return novedad(
      'promesa_pago',
      fechaPromesa(f, numeros, ctx.hoy),
      valor >= MONTO_BAJO ? `Prometió pagar ${pesosHumano(valor)}` : '',
    );
  }

  const pagoHecho = hay(f, PAGADO);
  if (tipoClaro) {
    if (pagoHecho && !dijoNo && plata.length > 0) {
      return no('Dijiste una novedad y un pago. Regístralos por separado.');
    }
    return novedad(tipoClaro, null, '');
  }
  if (dijoNo) {
    if (cliente.certeza === 'ninguno' && !cliente.dicho) return no(`¿Quién no pagó? ${EJEMPLO}`);
    return novedad('otro', null, notaDe(f, cliente));
  }

  // --- pago
  if (pagoHecho) {
    if (negado || quiza || contado || yoPague || hay(f, FUTURO)) {
      return no(
        'Eso no suena a un pago ya recibido, así que no preparo ningún cobro. Di solo lo que recibiste: «Ana Díaz pagó 5.000».',
      );
    }
    const monto = leerMonto(plata, f);
    const pasado = diaPasado(f, numeros);
    if (pasado) {
      monto.avisos.push({
        codigo: 'fecha_pasada',
        texto: `Dijiste «${pasado}». Kuadra registra el cobro con la fecha de hoy. Si ya estaba anotado, no lo repitas.`,
      });
    }
    return { tipo: 'pago', cliente, ...leerMetodo(f, ctx.bancos ?? []), ...monto };
  }

  // --- lo demás
  if (plata.length > 0 || f.invalido) {
    return no('No entendí si te pagó. Di, por ejemplo, «Ana Díaz pagó 5.000».');
  }
  if (cliente.certeza !== 'ninguno') {
    const nota = notaDe(f, cliente);
    if (nota.split(' ').length >= 2) return novedad('otro', null, nota);
  }
  return no(`No entendí. ${EJEMPLO}`);
}

/**
 * El reconocedor da varias versiones. Manda la primera; otra solo si de la primera no salió nada,
 * y si dos versiones traen un cobro por valores distintos, se pregunta cuál es.
 */
export function interpretarAlternativas(
  alternativas: readonly string[],
  ctx: ContextoFrase,
): { frase: string; intencion: Intencion } {
  const [primera = '', ...otras] = alternativas;
  const intencion = interpretar(primera, ctx);
  const debil =
    intencion.tipo === 'no_entendido' ||
    (intencion.tipo === 'novedad' && intencion.novedad === 'otro');
  if (debil) {
    // Solo se busca otra versión si la primera no traía negación, futuro ni condicional.
    const f = preparar(primera);
    if (!hay(f, `${NEGACION}|${FUTURO}|${CONTADO}`) && !condicional(f)) {
      for (const o of otras) {
        const i = interpretar(o, ctx);
        const sirve =
          intencion.tipo === 'no_entendido' ? i.tipo !== 'no_entendido' : i.tipo === 'pago';
        if (sirve) return { frase: o, intencion: i };
      }
    }
    return { frase: primera, intencion };
  }
  if (intencion.tipo === 'pago' && intencion.monto !== null) {
    const distintos = otras
      .map((o) => interpretar(o, ctx))
      .flatMap((i) => (i.tipo === 'pago' && i.monto !== null ? [i.monto] : []))
      .filter((m) => m !== intencion.monto);
    if (distintos.length > 0) {
      return {
        frase: primera,
        intencion: {
          ...intencion,
          monto: null,
          opciones: [...new Set([intencion.monto, ...distintos])],
          avisos: [{ codigo: 'varios_montos', texto: 'No estoy seguro del valor. ¿Cuál dijiste?' }],
        },
      };
    }
  }
  return { frase: primera, intencion };
}
