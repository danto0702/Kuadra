import { describe, expect, it } from 'vitest';
import type { ClienteVoz } from './clientes';
import { interpretar, interpretarAlternativas } from './interpretar';
import type { Intencion } from './interpretar';

const c = (id: string, nombre: string, apodo?: string, direccion?: string): ClienteVoz => ({
  id,
  nombre,
  apodo,
  direccion,
});

const clientes = [
  c('ana', 'Ana Díaz', 'Tienda Anita', 'Cra 1'),
  c('jose', 'José Vargas', 'Panadería Don José'),
  c('yolanda', 'Yolanda Hernández'),
  c('carlos1', 'Carlos Ruiz', 'Ferretería El Tornillo', 'Cll 4'),
  c('carlos2', 'Carlos Ruiz', 'El Paisa', 'Cll 9'),
  c('rosa', 'Rosa Gómez'),
  c('domingo', 'Domingo Pérez'),
  c('julio', 'Julio Castro'),
  c('nubia', 'Nubia Quintero', 'La Esquina'),
  c('beatriz', 'Beatriz Zuluaga'),
  c('veinticuatro', 'Omar Salas', 'Tienda 24'),
];
// Viernes 25 de diciembre de 2026.
const ctx = { clientes, hoy: '2026-12-25', bancos: ['Nequi', 'Daviplata', 'Bancolombia', 'Bre-B'] };

const id = (i: Intencion) =>
  i.tipo === 'pago' || i.tipo === 'novedad' ? i.cliente.candidatos.map((x) => x.id) : [];

describe('pagos: montos como se dicen en Colombia', () => {
  it.each<[string, number]>([
    ['La señora Ana Díaz pagó 5.000 pesos hoy', 5000],
    ['Ana Díaz pagó 5 000', 5000],
    ['Ana Díaz pagó 5000', 5000],
    ['Ana Díaz pagó 5 mil', 5000],
    ['Ana Díaz pagó cinco mil', 5000],
    ['Ana Díaz pagó ciento veinte mil quinientos', 120500],
    ['Ana Díaz pagó veinte mil pesos', 20000],
    ['Ana Díaz pagó 50 lucas', 50000],
    ['Ana Díaz pagó cincuenta lucas', 50000],
    ['Ana Díaz pagó un millón doscientos', 1200000],
    ['Ana Díaz pagó dos millones quinientos mil', 2500000],
    ['Ana Díaz pagó un millón y medio', 1500000],
    ['Ana Díaz pagó $20,000', 20000],
    ['Ana Díaz pagó $ 1.200.000', 1200000],
    ['Ana Díaz pagó mil', 1000],
    ['Ana Díaz pagó mil quinientos', 1500],
    ['Ana Díaz pagó treinta y cinco mil', 35000],
    ['Ana Díaz pagó veinticinco mil', 25000],
    ['Ana Díaz pagó 20 mil quinientos', 20500],
    ['Don José abonó 15.000', 15000],
    ['Doña Yolanda me dio diez mil', 10000],
    ['Recibí 8.000 de Rosa Gómez', 8000],
    ['Rosa canceló doce mil', 12000],
    ['Ana Díaz pagó 5.000 no más', 5000],
    ['sí, Ana Díaz pagó 5.000', 5000],
    ['esta mañana Ana Díaz pagó 5.000', 5000],
    ['Domingo Pérez pagó 7.000', 7000],
    ['don Julio me pagó 9.000', 9000],
    ['Tienda 24 pagó 5.000', 5000],
  ])('«%s» -> %i', (frase, monto) => {
    const i = interpretar(frase, ctx);
    expect(i).toMatchObject({ tipo: 'pago', monto });
    expect(id(i)).toHaveLength(1);
    expect(i.tipo === 'pago' && i.cliente.certeza).toBe('seguro');
  });

  it.each([
    ['Ana Díaz pagó 5', 5, 'monto_bajo'],
    ['Ana Díaz pagó quinientos', 500, 'monto_bajo'],
    ['Ana Díaz pagó un millón doscientos', 1200000, 'monto_interpretado'],
  ])('«%s» conserva %i y avisa', (frase, monto, codigo) => {
    const i = interpretar(frase, ctx);
    expect(i).toMatchObject({ tipo: 'pago', monto });
    expect(i.tipo === 'pago' && i.avisos.map((a) => a.codigo)).toContain(codigo);
  });

  it.each([
    'Ana Díaz pagó 0',
    'Ana Díaz pagó -5000',
    'Ana Díaz pagó 5,50',
    'Ana Díaz pagó 12.5',
    'Ana Díaz pagó mil quinientos millones',
  ])('«%s» no da monto', (frase) => {
    const i = interpretar(frase, ctx);
    expect(i).toMatchObject({ tipo: 'pago', monto: null });
    expect(i.tipo === 'pago' && i.avisos[0]?.codigo).toBe('monto_invalido');
  });

  it.each<[string, number[]]>([
    ['Ana Díaz pagó cinco mil, no, diez mil', [5000, 10000]],
    ['Ana Díaz pagó 5.000 perdón 10.000', [5000, 10000]],
    ['Ana Díaz pagó 5.000 digo 6.000', [5000, 6000]],
    ['Ana Díaz pagó 5.000 mejor 7.000', [5000, 7000]],
    ['Ana Díaz pagó cinco mil diez mil', [5000, 10000]],
    ['Ana Díaz pagó cinco mil y diez mil', [5000, 10000]],
    ['Ana Díaz pagó 3.000 y 4.000', [3000, 4000]],
  ])('«%s» pregunta cuál', (frase, opciones) => {
    const i = interpretar(frase, ctx);
    expect(i).toMatchObject({ tipo: 'pago', monto: null, opciones });
  });

  it('sin valor, queda por preguntar', () => {
    expect(interpretar('Ana Díaz pagó la cuota', ctx)).toMatchObject({ tipo: 'pago', monto: null });
    expect(interpretar('Ana Díaz pagó 2 cuotas', ctx)).toMatchObject({ tipo: 'pago', monto: null });
  });

  it.each<[string, string, string]>([
    ['Ana Díaz pagó 5.000 por Nequi', 'digital', 'Nequi'],
    ['Ana Díaz me consignó 5.000 a Bancolombia', 'digital', 'Bancolombia'],
    ['Ana Díaz pagó 5.000 por Daviplata', 'digital', 'Daviplata'],
    ['Ana Díaz pagó 5.000 por Bre-B', 'digital', 'Bre-B'],
    ['Ana Díaz pagó 5.000 por transferencia', 'digital', ''],
    ['Ana Díaz pagó 5.000 al banco', 'digital', ''],
    ['Ana Díaz pagó 5.000 en efectivo', 'efectivo', ''],
    ['Ana Díaz pagó 5.000', 'efectivo', ''],
    ['Ana Díaz pagó 5.000 en efectivo y 3.000 por Nequi', 'mixto', 'Nequi'],
  ])('«%s» -> %s %s', (frase, metodo, banco) => {
    expect(interpretar(frase, ctx)).toMatchObject({ tipo: 'pago', metodo, banco });
  });

  it.each([
    'Ana Díaz pagó ayer 5.000',
    'Ana Díaz pagó 5.000 anteayer',
    'Ana Díaz pagó 5.000 anoche',
    'Ana Díaz pagó 5.000 la semana pasada',
    'Ana Díaz pagó 5.000 el lunes',
    'Ana Díaz pagó 5.000 el 20',
    'Ana Díaz pagó 5.000 el otro día',
  ])('«%s» avisa que no se registra con esa fecha', (frase) => {
    const i = interpretar(frase, ctx);
    expect(i).toMatchObject({ tipo: 'pago', monto: 5000 });
    expect(i.tipo === 'pago' && i.avisos.map((a) => a.codigo)).toContain('fecha_pasada');
  });
});

describe('clientes: nunca se elige en silencio entre parecidos', () => {
  it.each<[string, string[], string]>([
    ['ana dias pagó 5.000', ['ana'], 'seguro'],
    ['la tienda anita pagó 5.000', ['ana'], 'seguro'],
    ['la señora yolanda ernandes pagó 5.000', ['yolanda'], 'seguro'],
    ['Jose Bargas pagó 5.000', ['jose'], 'seguro'],
    ['Beatris Suluaga pagó 5.000', ['beatriz'], 'seguro'],
    ['la esquina pagó 5.000', ['nubia'], 'seguro'],
    ['Yolanda Hernandes pagó 5.000', ['yolanda'], 'seguro'],
    ['Ana Pérez pagó 5.000', ['ana', 'domingo'], 'varios'],
    ['Ana Gómez pagó 5.000', ['ana', 'rosa'], 'varios'],
    ['Ana Ramírez pagó 5.000', ['ana'], 'dudoso'],
    ['Yolanda Hernanez pagó 5.000', ['yolanda'], 'dudoso'],
    ['Carlos Ruiz pagó 5.000', ['carlos1', 'carlos2'], 'varios'],
    ['Carlos pagó 5.000', ['carlos1', 'carlos2'], 'varios'],
    ['El Paisa pagó 5.000', ['carlos2'], 'seguro'],
  ])('«%s»', (frase, ids, certeza) => {
    const i = interpretar(frase, ctx);
    expect(i.tipo).toBe('pago');
    expect([...id(i)].sort()).toEqual([...ids].sort());
    expect(i.tipo === 'pago' && i.cliente.certeza).toBe(certeza);
  });

  it('un nombre que no está en la ruta queda para el buscador', () => {
    const i = interpretar('doña Gertrudis pagó 5.000', ctx);
    expect(i).toMatchObject({
      tipo: 'pago',
      cliente: { certeza: 'ninguno', candidatos: [], dicho: 'gertrudis' },
    });
  });

  it('una palabra genérica sola no identifica a nadie', () => {
    const i = interpretar('la tienda pagó 5.000', ctx);
    expect(i.tipo === 'pago' && i.cliente.certeza).toBe('ninguno');
  });
});

describe('lo que NO es un cobro', () => {
  it.each([
    'Ana Díaz hubiera pagado 5.000',
    'Ana Díaz habría pagado 5.000',
    'falso que Ana Díaz pagó 5.000',
    'Ana Díaz no pagó',
    'Ana Díaz no me pagó 5.000',
    'Ana Díaz no pagó 5.000',
    'Ana Díaz nunca pagó 5.000',
    'Ana Díaz tampoco me pagó 5.000',
    'Ana Díaz va a pagar 5.000 el viernes',
    'Ana Díaz pagará 5.000',
    'Ana Díaz paga 5.000 mañana',
    'dice que pagó 5.000 Ana Díaz',
    'Ana Díaz dice que pagó',
    'según Ana Díaz ya pagó 5.000',
    'si Ana Díaz pagó 5.000',
    'cuando Ana Díaz pagó 5.000',
    'Ana Díaz pagaría 5.000',
    'ojalá Ana Díaz pagó 5.000',
    'Ana Díaz quiere que le anote que pagó 5.000',
    'falta que Ana Díaz pague 5.000',
    'Ana Díaz debe pagar 5.000',
    'Ana Díaz quedó de pagar 5.000',
    'Ana Díaz prometió pagar 5.000',
    'borra el pago de Ana Díaz de 5.000',
    'anula lo que pagó Ana Díaz 5.000',
    'Ana Díaz casi pagó 5.000',
    'pensé que Ana Díaz pagó 5.000',
    'le devolví a Ana Díaz lo que pagó, 5.000',
    'Ana Díaz pagó 5.000 y el resto lo paga el viernes',
    '¿Ana Díaz pagó 5.000?',
    'cuánto pagó Ana Díaz',
    'Ana Díaz 5.000',
    'Ana Díaz',
    'qué bonito día',
    '',
  ])('«%s»', (frase) => {
    expect(interpretar(frase, ctx).tipo).not.toBe('pago');
  });
});

describe('novedades', () => {
  it.each<[string, string, string | null]>([
    ['Ana Díaz no estaba', 'no_encontrado', null],
    ['no encontré a la señora Ana Díaz', 'no_encontrado', null],
    ['no lo encontré a don José', 'no_encontrado', null],
    ['el local de Ana Díaz estaba cerrado', 'local_cerrado', null],
    ['Ana Díaz tenía cerrado', 'local_cerrado', null],
    ['don José viajó', 'viajo', null],
    ['Rosa Gómez está de viaje', 'viajo', null],
    ['Ana Díaz paga el viernes', 'promesa_pago', '2027-01-01'],
    ['Ana Díaz paga mañana', 'promesa_pago', '2026-12-26'],
    ['Ana Díaz paga pasado mañana', 'promesa_pago', '2026-12-27'],
    ['Ana Díaz va a pagar 5.000 el viernes', 'promesa_pago', '2027-01-01'],
    ['Ana Díaz paga el 30', 'promesa_pago', '2026-12-30'],
    ['Ana Díaz paga el treinta', 'promesa_pago', '2026-12-30'],
    ['Ana Díaz paga el 5', 'promesa_pago', '2027-01-05'],
    ['Ana Díaz prometió pagar el lunes', 'promesa_pago', '2026-12-28'],
    ['Ana Díaz paga el 2 de enero', 'promesa_pago', '2027-01-02'],
    ['Ana Díaz paga en 3 días', 'promesa_pago', '2026-12-28'],
    ['Ana Díaz paga a fin de mes', 'promesa_pago', '2026-12-31'],
    ['Ana Díaz dice que paga mañana', 'promesa_pago', '2026-12-26'],
    ['Ana Díaz paga la otra semana', 'promesa_pago', null],
    ['Ana Díaz va a pagar', 'promesa_pago', null],
    ['Ana Díaz no pagó', 'otro', null],
    ['Ana Díaz no va a pagar', 'otro', null],
    ['Ana Díaz cambió de número', 'otro', null],
  ])('«%s» -> %s %s', (frase, novedad, fecha) => {
    const i = interpretar(frase, ctx);
    expect(i).toMatchObject({ tipo: 'novedad', novedad, fechaPromesa: fecha });
    expect(id(i)).toHaveLength(1);
  });

  it('la nota de «otro» no repite el nombre', () => {
    expect(interpretar('la señora Ana Díaz cambió de número', ctx)).toMatchObject({
      nota: 'Cambió de número',
    });
  });

  it('un pago y una promesa en la misma frase se piden aparte', () => {
    expect(interpretar('Ana Díaz pagó 5.000 y el resto lo paga el viernes', ctx).tipo).toBe(
      'no_entendido',
    );
  });

  it('el nombre de un negocio no convierte la frase en un gasto', () => {
    const conTaller = { ...ctx, clientes: [...clientes, c('t', 'Pepe Rey', 'Taller Pepe')] };
    expect(interpretar('taller Pepe no estaba', conTaller)).toMatchObject({
      tipo: 'novedad',
      novedad: 'no_encontrado',
    });
  });

  it('una novedad y un pago en la misma frase se piden aparte', () => {
    expect(interpretar('el local de Ana estaba cerrado pero la vecina pagó 5.000', ctx).tipo).toBe(
      'no_entendido',
    );
  });
});

describe('gastos', () => {
  it.each<[string, string, number]>([
    ['gasté 10.000 en gasolina', 'gasolina', 10000],
    ['tanqueé 15 mil', 'gasolina', 15000],
    ['peaje de 8.500', 'peajes', 8500],
    ['pagué 9.000 de almuerzo', 'alimentacion', 9000],
    ['me gasté doce mil en una despinchada', 'mantenimiento', 12000],
    ['gasto de 3.000 en minutos', 'otro', 3000],
    ['gasolina veinte mil', 'gasolina', 20000],
    ['compré aceite por 25 lucas', 'mantenimiento', 25000],
  ])('«%s» -> %s %i', (frase, categoria, monto) => {
    expect(interpretar(frase, ctx)).toMatchObject({ tipo: 'gasto', categoria, monto });
  });

  it.each(['no gasté nada en gasolina', 'voy a tanquear 10.000', 'mañana gasté 10.000'])(
    '«%s» no es un gasto',
    (frase) => expect(interpretar(frase, ctx).tipo).not.toBe('gasto'),
  );
});

describe('propiedad: negación, futuro o condicional nunca producen cobro', () => {
  const sujetos = ['Ana Díaz', 'la señora Ana Díaz', 'don José', 'Rosa'];
  const montos = ['', '5.000', 'cinco mil pesos', '50 lucas'];
  const marcas = [
    'no',
    'no me',
    'nunca',
    'tampoco',
    'todavía no',
    'va a',
    'me va a',
    'mañana',
    'el otro mes después',
    'si',
    'cuando',
    'tal vez',
    'de pronto',
    'quizás',
    'ojalá',
    'dice que',
    'dijo que',
    'promete que',
    'podría ser que',
    'creo que',
  ];
  const verbos = ['pagó', 'pago', 'abonó', 'canceló', 'me dio', 'consignó', 'pagará', 'pagar'];

  it('en ninguna combinación', () => {
    let total = 0;
    const culpables: string[] = [];
    for (const s of sujetos) {
      for (const m of montos) {
        for (const marca of marcas) {
          for (const v of verbos) {
            for (const frase of [
              `${s} ${marca} ${v} ${m}`,
              `${marca} ${s} ${v} ${m}`,
              `${s} ${v} ${m} ${marca === 'si' ? 'si puede' : marca}`,
            ]) {
              total += 1;
              if (interpretar(frase, ctx).tipo === 'pago') culpables.push(frase);
            }
          }
        }
      }
    }
    expect(total).toBeGreaterThan(5000);
    expect(culpables).toEqual([]);
  });
});

describe('alternativas del reconocedor', () => {
  it('dos valores distintos se preguntan', () => {
    const r = interpretarAlternativas(['Ana Díaz pagó 5000', 'Ana Díaz pagó 500'], ctx);
    expect(r.intencion).toMatchObject({ monto: null, opciones: [5000, 500] });
  });
  it('usa otra versión si la primera no dice nada', () => {
    const r = interpretarAlternativas(['ana días pan go', 'Ana Díaz pagó 5000'], ctx);
    expect(r.intencion).toMatchObject({ tipo: 'pago', monto: 5000 });
  });
  it('nunca reemplaza una negación por un cobro', () => {
    const r = interpretarAlternativas(['no sé si Ana pagó', 'Ana Díaz pagó 5000'], ctx);
    expect(r.intencion.tipo).not.toBe('pago');
  });
});
