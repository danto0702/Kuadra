import { describe, expect, it } from 'vitest';
import { textoComprobante } from './comprobante';
import { dbNueva } from './pruebas';
import { estadoPago, limpiar, medioPago, pdfRecibo, textoPazYSalvo } from './pdf';
import { cargarRecibo, numeroComprobante } from './recibo';
import type { EstadoCuenta } from './reportes';
import type { PagoLocal } from './tipos';

const pago = (id: string, extra: Partial<PagoLocal>): PagoLocal =>
  ({
    id,
    credito_id: 'c1',
    cliente_id: 'x',
    grupo_pago_id: 'aaaa-bbbb-1234abcd',
    metodo: 'efectivo',
    monto: 3000,
    estado: 'pendiente',
    estado_verificacion: 'no_aplica',
    base_servidor: false,
    client_created_at: '2026-12-22T15:00:00Z',
    creado_ms: 1000,
    ...extra,
  }) as PagoLocal;

async function db(pagos: PagoLocal[]) {
  const d = dbNueva();
  await d.cuotas.put({
    id: 'q',
    credito_id: 'c1',
    numero: 1,
    vencimiento: '2026-12-22',
    valor: 10_000,
    pagado: 0,
  });
  await d.pagos.bulkPut(pagos);
  return d;
}

describe('comprobante de un cobro', () => {
  it('un mixto es un solo comprobante con dos partes y número corto', async () => {
    const d = await db([
      pago('p2', { metodo: 'digital', monto: 2000, estado_verificacion: 'por_verificar' }),
      pago('p1', {}),
    ]);
    const r = (await cargarRecibo(d, 'aaaa-bbbb-1234abcd'))!;
    expect(numeroComprobante('aaaa-bbbb-1234abcd')).toBe('1234ABCD');
    expect(r.pdf.partes.map((p) => [p.metodo, p.porVerificar])).toEqual([
      ['efectivo', false],
      ['digital', true],
    ]);
    expect(r.pdf.saldo).toBe(5000);
    expect(r.pdf.saldoEtiqueta).toBe('Nuevo saldo');
    expect(textoComprobante(r.pdf)).toContain('no es una factura electrónica');
  });

  it('con un abono posterior rotula el saldo a la fecha de emisión', async () => {
    const d = await db([pago('p1', {}), pago('p9', { grupo_pago_id: 'otro', creado_ms: 2000 })]);
    const r = (await cargarRecibo(d, 'aaaa-bbbb-1234abcd'))!;
    expect(r.pdf.saldoEtiqueta).toBe('Saldo a la fecha de emisión');
    expect(r.pdf.saldo).toBe(4000);
  });

  it('la compensación de una renovación no tiene comprobante y se rotula "Renovación"', async () => {
    const d = await db([pago('p1', { metodo: 'compensacion' as PagoLocal['metodo'] })]);
    expect(await cargarRecibo(d, 'aaaa-bbbb-1234abcd')).toBeNull();
    const fila = { metodo: 'compensacion', banco: null, referencia: null } as Parameters<
      typeof medioPago
    >[0];
    expect(medioPago(fila)).toBe('Renovación');
    expect(estadoPago({ ...fila, estado: 'anulado' })).toBe('Anulado');
  });

  it('anulados y rechazados no tienen comprobante', async () => {
    const d = await db([
      pago('p1', { anulado_en: '2026-12-22T16:00:00Z' }),
      pago('p2', { estado_verificacion: 'rechazado' }),
    ]);
    expect(await cargarRecibo(d, 'aaaa-bbbb-1234abcd')).toBeNull();
  });
});

describe('PDF', () => {
  it('conserva tildes y ñ y reemplaza lo que la fuente no tiene', () => {
    expect(limpiar('Muñoz Peña, José\u202fp.\u00a0m. −5 🚀 Łódź')).toBe(
      'Muñoz Peña, José\u00a0p.\u00a0m. -5 ? ?ódz',
    );
  });

  it('genera un recibo con un nombre muy largo', async () => {
    const r = (await cargarRecibo(await db([pago('p1', {})]), 'aaaa-bbbb-1234abcd'))!;
    const blob = pdfRecibo({ ...r.pdf, cliente: 'Nombre '.repeat(40) + 'X'.repeat(120) });
    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBeGreaterThan(500);
  });

  it('el paz y salvo solo afirma lo pedido', () => {
    const estado = {
      org: { nombre: 'Créditos Ñandú', zona_horaria: 'America/Bogota' },
      cliente: { nombre: 'Ana Muñoz', documento: '123' },
    } as EstadoCuenta;
    const texto = textoPazYSalvo(estado, {
      fecha_inicio: '2026-10-01',
      total: 120_000,
      pagado_en: '2026-11-20',
    } as EstadoCuenta['creditos'][number]);
    expect(texto).toBe(
      'Créditos Ñandú hace constar que Ana Muñoz (documento 123) pagó en su totalidad el crédito ' +
        'iniciado el 1 de octubre de 2026, por valor de $ 120.000, con fecha del último pago el ' +
        '20 de noviembre de 2026.',
    );
  });
});
