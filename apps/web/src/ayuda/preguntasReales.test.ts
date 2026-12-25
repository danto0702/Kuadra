import { describe, expect, it } from 'vitest';
import type { Rol } from '../datos/tipos';
import { ARTICULOS as articulos } from './articulos';
import { buscar, decidir } from './buscar';

const decision = (texto: string, rol: Rol | null) => decidir(buscar(texto, { rol, articulos }));

/** Como escribe la gente, contra la ayuda de verdad: lo esperado sale primero. */
describe('Pascalbot con la ayuda real', () => {
  it.each<[string, Rol | null, string]>([
    ['por que no puedo cobrar', 'cobrador', 'no-puedo-cobrar'],
    ['no me deja cobrar', 'cobrador', 'no-puedo-cobrar'],
    ['me ekivoque de cliente', 'cobrador', 'deshacer-cobro'],
    ['no me deja deshacer', 'admin', 'deshacer-cobro-supervisor'],
    ['no tengo datos en el celular', 'cobrador', 'sin-senal'],
    ['como entrego la plata', 'cobrador', 'entrega-parcial'],
    ['se me olvido la clave', 'cobrador', 'olvide-pin-equipo'],
    ['quiero cambiar mi clave', 'cobrador', 'cambiar-mi-pin'],
    ['me cambiaron el pin y no envia', 'cobrador', 'reconectar-cuenta'],
    ['el cliente no estaba', 'cobrador', 'registrar-novedad'],
    ['pagó por nequi', 'cobrador', 'cobrar-digital'],
    ['me pagaron de mas', 'cobrador', 'abono-parcial'],
    ['tanqueé la moto donde lo anoto', 'cobrador', 'registrar-gasto'],
    ['me falta plata en la caja', 'cobrador', 'mi-caja'],
    ['no aparece un cliente', 'cobrador', 'buscar-cliente'],
    ['con este sol no veo la pantalla', 'cobrador', 'tema-sol'],
    ['imprimir recibo', 'cobrador', 'impresora-termica'],
    ['cambiar de telefono', 'cobrador', 'telefono-nuevo'],
    ['como registro un pago hablando', 'cobrador', 'registrar-por-voz'],
    ['no me escucha el microfono', 'cobrador', 'voz-no-me-oye'],
    ['que frases le puedo decir', 'cobrador', 'voz-frases'],
    ['generar recibo', 'cobrador', 'recibo-rapido'],
    ['cuantas visitas me quedan', 'cobrador', 'tiempo-de-ruta'],
    ['como fijo los minutos por visita', 'admin', 'minutos-por-visita'],
    ['como cierro la caja', 'cobrador', 'precierre'],
    ['como cierro la caja', 'supervisor', 'cerrar-caja'],
    ['aprobar transferencia', 'supervisor', 'verificar-pagos'],
    ['como meto un trabajador nuevo', 'admin', 'crear-persona'],
    ['quiero prestarle otra vez al mismo', 'admin', 'renovar-credito'],
    ['como cambio el interes', 'admin', 'condiciones-credito'],
    ['donde pongo mi qr de nequi', 'admin', 'cargar-qr'],
    ['me robaron el celular', 'admin', 'telefono-perdido-equipo'],
    ['un cobrador me esta robando', 'admin', 'control-cobrador'],
    ['ganancias del mes', 'admin', 'indicadores-periodo'],
    ['cuanto vale el programa', 'admin', 'precios'],
    ['pagar la mensualidad', 'admin', 'pagar-plan'],
    ['como se instala en iphone', null, 'instalar-iphone'],
    ['cuanto cuesta', null, 'precios'],
    ['es seguro', null, 'seguridad-datos'],
  ])('«%s» (%s) → %s', (texto, rol, id) => {
    expect(decision(texto, rol).opciones[0]?.articulo.id).toBe(id);
  });

  it.each(['quien gano el partido', 'receta de arepas', 'cuanto esta el dolar'])(
    '«%s» no tiene respuesta',
    (texto) => {
      expect(decision(texto, 'cobrador').tipo).toBe('nada');
    },
  );
});
