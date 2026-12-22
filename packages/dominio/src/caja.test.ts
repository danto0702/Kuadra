import { describe, expect, it } from 'vitest';
// El mismo caso que verifica el servidor en supabase/tests/kuadra_test_etapa5.sql.
import casos from '../../../supabase/tests/casos_caja.json';
import { ecuacionCaja } from './caja';
import type { GastoCaja, MovimientoCaja, PagoCaja } from './caja';

describe('ecuación de caja', () => {
  it('da los mismos términos que el servidor con los mismos datos', () => {
    const r = ecuacionCaja(
      casos.base_inicial,
      casos.pagos as PagoCaja[],
      casos.gastos as GastoCaja[],
      casos.movimientos as MovimientoCaja[],
    );
    expect(r).toEqual(casos.esperado);
  });

  it('sin movimientos el esperado es la base', () => {
    expect(ecuacionCaja(50_000, [], [], []).esperado).toBe(50_000);
  });

  it('lo anulado, rechazado o por confirmar no cuenta', () => {
    const r = ecuacionCaja(
      0,
      [
        { monto: 10, metodo: 'efectivo', anulado: true },
        { monto: 10, metodo: 'digital', cuenta_destino: 'cobrador', rechazado: true },
        { monto: 10, metodo: 'digital', cuenta_destino: 'negocio' },
        { monto: 10, metodo: 'compensacion' },
      ],
      [{ monto: 10, requiere_aprobacion: true }],
      [{ tipo: 'entrega_parcial', monto: 10, estado_confirmacion: 'por_confirmar' }],
    );
    expect(r.esperado).toBe(0);
  });
});
