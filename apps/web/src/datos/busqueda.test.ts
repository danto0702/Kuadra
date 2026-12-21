import { describe, expect, it } from 'vitest';
import { buscarClientes, prepararCliente } from './busqueda';
import { normalizar, normalizarDocumento } from './normalizar';
import { construirRuta, filtrarFilas } from './ruta';
import { cuotasConPendientes, saldoDe } from './saldo';
import type { Cliente, Credito, Cuota, PagoLocal } from './tipos';

const cliente = (i: number, extra: Partial<Cliente> = {}): Cliente => ({
  id: `c${i}`,
  org_id: 'o',
  ruta_id: 'r',
  nombre: `Persona ${i}`,
  apodo: `Negocio ${i}`,
  documento: String(1_000_000 + i),
  telefono: null,
  direccion: null,
  lat: null,
  lng: null,
  ...extra,
});

describe('búsqueda normalizada', () => {
  it('ignora tildes, mayúsculas y signos', () => {
    expect(normalizar('  Peluquería   ESTILO.  ')).toBe('peluqueria estilo');
    expect(normalizarDocumento('1.234.567-8')).toBe('12345678');
  });

  it('encuentra por nombre, apodo y documento', () => {
    const lista = [
      prepararCliente(
        cliente(1, { nombre: 'José Peña', apodo: 'Peluquería Estilo', documento: '1.020.304' }),
      ),
      prepararCliente(
        cliente(2, { nombre: 'Ana Gómez', apodo: 'Frutas Don Jairo', documento: '99887766' }),
      ),
    ];
    expect(buscarClientes(lista, 'jose pena').map((c) => c.id)).toEqual(['c1']);
    expect(buscarClientes(lista, 'PELUQUERIA').map((c) => c.id)).toEqual(['c1']);
    expect(buscarClientes(lista, 'don jairo').map((c) => c.id)).toEqual(['c2']);
    expect(buscarClientes(lista, '1020304').map((c) => c.id)).toEqual(['c1']);
    expect(buscarClientes(lista, 'gomez frutas').map((c) => c.id)).toEqual(['c2']);
    expect(buscarClientes(lista, '')).toHaveLength(2);
    expect(buscarClientes(lista, 'zzz')).toHaveLength(0);
  });
});

describe('saldo provisional', () => {
  const cuotas: Cuota[] = [1, 2, 3].map((n) => ({
    id: `q${n}`,
    credito_id: 'cr',
    numero: n,
    vencimiento: `2026-12-0${n}`,
    valor: 5000,
    pagado: 0,
  }));
  const pago = (id: string, monto: number, extra: Partial<PagoLocal> = {}): PagoLocal => ({
    id,
    org_id: 'o',
    credito_id: 'cr',
    cliente_id: 'c1',
    ruta_id: 'r',
    cobrador_id: 'p',
    sesion_caja_id: 's',
    metodo: 'efectivo',
    cuenta_destino: null,
    monto,
    banco: null,
    referencia: null,
    grupo_pago_id: id,
    origen: 'campo',
    estado_verificacion: 'no_aplica',
    client_created_at: '',
    dispositivo_id: 'd',
    lat: null,
    lng: null,
    estado: 'pendiente',
    base_servidor: false,
    creado_ms: Number(id.replace(/\D/g, '')),
    ...extra,
  });

  it('aplica FIFO sobre las cuotas del servidor con los pagos pendientes', () => {
    const v = cuotasConPendientes(cuotas, [pago('p2', 3000), pago('p1', 4000)]).get('cr')!;
    // p1 (más antiguo) paga 4000 de q1; p2 paga 1000 de q1 y 2000 de q2.
    expect(v.map((c) => c.saldo)).toEqual([0, 3000, 5000]);
    expect(saldoDe(v)).toBe(8000);
  });

  it('ignora pagos rechazados, anulados y los ya incluidos en la descarga', () => {
    const v = cuotasConPendientes(cuotas, [
      pago('p1', 5000, { estado: 'rechazado' }),
      pago('p2', 5000, { anulado_en: 'x' }),
      pago('p3', 5000, { base_servidor: true }),
    ]).get('cr')!;
    expect(saldoDe(v)).toBe(15000);
  });
});

describe('ruta del día', () => {
  it('ordena lo que se debe cobrar hoy primero y calcula cobrado vs esperado', () => {
    const hoy = '2026-12-21';
    const clientes = [1, 2].map((i) => prepararCliente(cliente(i)));
    const creditos: Credito[] = [1, 2].map((i) => ({ id: `cr${i}`, cliente_id: `c${i}` }));
    const cuotas: Cuota[] = [
      { id: 'a', credito_id: 'cr1', numero: 1, vencimiento: '2027-01-05', valor: 5000, pagado: 0 },
      { id: 'b', credito_id: 'cr2', numero: 1, vencimiento: '2026-12-20', valor: 5000, pagado: 0 },
    ];
    const { filas, resumen } = construirRuta({
      clientes,
      creditos,
      cuotas,
      pagos: [],
      hoy,
      sesionCajaId: 's',
    });
    expect(filas[0]!.cliente.id).toBe('c2');
    expect(filas[0]!.porCobrarHoy).toBe(true);
    expect(filas[0]!.montoSugerido).toBe(5000);
    expect(filas[0]!.diasMora).toBe(1);
    expect(resumen).toEqual({ cobrado: 0, esperado: 5000, porCobrar: 1 });
  });

  it('busca en menos de 100 ms con 1.000 clientes', () => {
    const hoy = '2026-12-21';
    const base = Array.from({ length: 1000 }, (_, i) => i + 1);
    const clientes = base.map((i) =>
      prepararCliente(cliente(i, { nombre: `Ánge ${i} Peña`, apodo: `Tienda Ñandú ${i}` })),
    );
    const creditos: Credito[] = base.map((i) => ({ id: `cr${i}`, cliente_id: `c${i}` }));
    const cuotas: Cuota[] = base.flatMap((i) =>
      [1, 2, 3, 4].map((k) => ({
        id: `q${i}-${k}`,
        credito_id: `cr${i}`,
        numero: k,
        vencimiento: `2026-12-${String(15 + k).padStart(2, '0')}`,
        valor: 5000,
        pagado: 0,
      })),
    );
    const { filas } = construirRuta({
      clientes,
      creditos,
      cuotas,
      pagos: [],
      hoy,
      sesionCajaId: 's',
    });
    expect(filas).toHaveLength(1000);
    const t0 = performance.now();
    const a = filtrarFilas(filas, 'tienda nandu 99');
    const b = filtrarFilas(filas, 'ange 500');
    const dt = performance.now() - t0;
    expect(a.length).toBeGreaterThan(0);
    expect(b.length).toBeGreaterThan(0);
    expect(dt / 2).toBeLessThan(100);
  });
});
