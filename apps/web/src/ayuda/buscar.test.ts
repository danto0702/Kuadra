import { describe, expect, it } from 'vitest';
import { buscar, decidir, soloPalabrasConocidas } from './buscar';
import { ARTICULOS_FICTICIOS as articulos } from './ficticios';
import type { Rol } from '../datos/tipos';

const decision = (texto: string, rol: Rol | null = 'cobrador') =>
  decidir(buscar(texto, { rol, articulos }));
/** El primero que se le ofrece a la persona, respondiendo o preguntando «¿Te refieres a…?». */
const primero = (texto: string, rol: Rol | null = 'cobrador') =>
  decision(texto, rol).opciones[0]?.articulo.id;

describe('buscador de la ayuda', () => {
  it.each([
    ['como cobro una cuota', 'cobrar-cuota'],
    ['COMO COBRAR UNA CUOTA', 'cobrar-cuota'],
    ['como cobrro una cuota', 'cobrar-cuota'],
    ['cobre una cuoata', 'cobrar-cuota'],
    ['me pagaron en plata', 'cobrar-cuota'],
    ['me equivoque de cliente', 'deshacer-cobro'],
    ['me ekivoque de cliente', 'deshacer-cobro'],
    ['borrar un cobro', 'deshacer-cobro'],
    ['como anular un pago', 'deshacer-cobro'],
    ['cobrar sin señal', 'sin-senal'],
    ['puedo cobrar sin internet?', 'sin-senal'],
    ['no tengo datos en la calle', 'sin-senal'],
    ['se me olvido la contraseña', 'olvide-pin'],
    ['olvide la clave', 'olvide-pin'],
    ['olbide mi pin', 'olvide-pin'],
    ['anotar gasto', 'registrar-gasto'],
    ['como pongo la gasolinna', 'registrar-gasto'],
    ['crear cliente', 'cliente-nuevo'],
    ['como agrego un clinte nuevo', 'cliente-nuevo'],
    ['hacer un prestamo', 'crear-credito'],
    ['quiero fiar mercancia', 'crear-credito'],
    ['precerrar caja', 'precierre-caja'],
    ['entregar la plata al final del dia', 'precierre-caja'],
    ['mandar recibo por wasap', 'comprobante-whatsapp'],
    ['enviar comprobante al celular del cliente', 'comprobante-whatsapp'],
  ])('«%s» lleva a %s', (texto, id) => {
    expect(primero(texto)).toBe(id);
  });

  it.each([
    ['aprovar un pago digital', 'verificar-pago'],
    ['descargar reporte en exel', 'exportar'],
    ['abrir la caja', 'abrir-caja'],
  ])('para la oficina, «%s» lleva a %s', (texto, id) => {
    expect(primero(texto, 'admin')).toBe(id);
  });

  it('una pregunta clara se responde; una vaga pregunta a cuál se refiere', () => {
    expect(decision('como deshago un cobro').tipo).toBe('claro');
    const vaga = decision('caja', 'admin');
    expect(vaga.tipo).not.toBe('nada');
    const ambigua = decision('cobro');
    expect(ambigua.tipo).toBe('ambiguo');
    expect(ambigua.opciones.length).toBeLessThanOrEqual(3);
  });

  it.each([
    'quién ganó el partido de ayer',
    'cuál es la tasa del dólar',
    'receta de arroz con pollo',
    'asdfgh qwerty',
    '',
    '¿?',
  ])('«%s»: reconoce que no sabe', (texto) => {
    expect(decision(texto).tipo).toBe('nada');
  });

  it('filtra por rol, y sin sesión solo lo público', () => {
    const ids = (texto: string, rol: Rol | null) =>
      buscar(texto, { rol, articulos }).map((r) => r.articulo.id);
    expect(ids('apruebo un pago digital', 'cobrador')).not.toContain('verificar-pago');
    expect(ids('precierro la caja', 'admin')).not.toContain('precierre-caja');
    expect(ids('cobrar sin internet', null)).toContain('sin-senal');
    expect(ids('como cobro una cuota', null)).not.toContain('cobrar-cuota');
    expect(ids('como cobro una cuota', 'bodeguero')).toContain('cobrar-cuota');
  });

  it('para WhatsApp quita lo que no conoce: nombres, números y correos', () => {
    const limpio = soloPalabrasConocidas(
      'como cobro a Pancracia Villamizar 3001234567 pancracia@correo.test',
      articulos,
    );
    expect(limpio).toContain('como cobro');
    expect(limpio).not.toMatch(/Pancracia|Villamizar|300|@/);
  });
});
