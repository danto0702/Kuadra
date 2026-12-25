import { describe, expect, it } from 'vitest';
import {
  calcularRitmo,
  duracionTxt,
  estadoDeRuta,
  fraseResumen,
  gestionesDeHoy,
  intervalosValidos,
  metaDeRuta,
  minutosRestantes,
} from './asistente';
import type { FilaRuta } from './ruta';
import type { NovedadLocal, PagoLocal } from './tipos';

// Las 10:00 en Bogotá.
const BASE = Date.parse('2026-12-25T15:00:00.000Z');
const HOY = '2026-12-25';
const min = (m: number) => BASE + m * 60_000;

const pago = (cliente: string, m: number, extra: Partial<PagoLocal> = {}) =>
  ({
    cliente_id: cliente,
    creado_ms: min(m),
    origen: 'campo',
    metodo: 'efectivo',
    estado: 'pendiente',
    estado_verificacion: 'no_aplica',
    monto: 5000,
    ...extra,
  }) as PagoLocal;
const novedad = (cliente: string, m: number) =>
  ({ cliente_id: cliente, creado_ms: min(m), estado: 'pendiente' }) as NovedadLocal;
const fila = (id: string, extra: Partial<FilaRuta> = {}) =>
  ({
    cliente: { id, nombre: id },
    porCobrarHoy: true,
    pagosHoy: [],
    ...extra,
  }) as unknown as FilaRuta;

describe('meta por visita', () => {
  it('la de la ruta manda; lo inválido se ignora', () => {
    const config = { minutos_por_visita: 10, minutos_por_visita_rutas: { a: 15, b: 0 } };
    expect(metaDeRuta(config, 'a')).toBe(15);
    expect(metaDeRuta(config, 'b')).toBe(10);
    expect(metaDeRuta({ minutos_por_visita: 500 }, 'a')).toBeNull();
    expect(metaDeRuta({}, 'a')).toBeNull();
  });
});

describe('ritmo del día', () => {
  it('una gestión por cliente, solo de hoy, sin oficina ni rechazados', () => {
    const g = gestionesDeHoy(
      [
        pago('a', 0),
        pago('a', 1),
        pago('b', 10, { origen: 'oficina' }),
        pago('c', 20, { estado: 'rechazado' }),
        pago('d', -24 * 60),
      ],
      [novedad('a', 30), novedad('e', 12)],
      HOY,
    );
    expect(g.map((x) => x.cliente_id)).toEqual(['a', 'e']);
  });

  it('ignora ráfagas y pausas largas', () => {
    const g = [0, 0.5, 10, 80, 90, 135, 181].map((m, i) => ({ cliente_id: `${i}`, ms: min(m) }));
    expect(intervalosValidos(g)).toEqual([9.5, 10, 45]);
  });

  it('parte de la meta y con 3 intervalos la mezcla con la mediana', () => {
    const g = (ms: number[]) => ms.map((m, i) => ({ cliente_id: `${i}`, ms: min(m) }));
    expect(calcularRitmo(12, g([0, 20, 40])).minutos).toBe(12);
    // Mediana 20 con 3 intervalos: mitad meta, mitad observado.
    expect(calcularRitmo(12, g([0, 20, 40, 60])).minutos).toBe(16);
    // Un valor atípico no mueve la mediana.
    expect(calcularRitmo(null, g([0, 10, 20, 64])).minutos).toBe(10);
    expect(calcularRitmo(null, g([0, 10])).minutos).toBeNull();
  });

  it('redondea a 5 minutos y dice «unos» o «unas»', () => {
    expect(minutosRestantes(3, 12)).toBe(35);
    expect(minutosRestantes(1, 1)).toBe(5);
    expect(minutosRestantes(0, 12)).toBe(0);
    expect(minutosRestantes(3, null)).toBeNull();
    expect(duracionTxt(45)).toBe('unos 45 min');
    expect(duracionTxt(70)).toBe('cerca de 1 h 10 min');
    expect(duracionTxt(130)).toBe('unas 2 h 10 min');
  });
});

describe('visitas que faltan', () => {
  const filas = [
    fila('cobrado', { porCobrarHoy: false, pagosHoy: [pago('cobrado', 0)] }),
    fila('novedad'),
    fila('oficina', { pagosHoy: [pago('oficina', 0, { origen: 'oficina' })] }),
    fila('pendiente'),
    fila('manana', { porCobrarHoy: false }),
  ];
  const e = estadoDeRuta({
    filas,
    plan: null,
    pagos: [],
    novedades: [novedad('novedad', 5)],
    hoy: HOY,
    meta: 12,
  });

  it('cuenta paradas de hoy sin cobro en la calle ni novedad', () => {
    expect(e.total).toBe(4);
    expect(e.hechas).toBe(2);
    expect(e.pendientes.map((f) => f.cliente.id)).toEqual(['oficina', 'pendiente']);
  });

  it('lo que se dice en voz alta no trae plata ni cifras del nombre', () => {
    const texto = fraseResumen(e, 'Tienda $5000 La 24');
    expect(texto).toBe('Te faltan 2 visitas, unos 25 minutos. Sigue Tienda La.');
  });
});
