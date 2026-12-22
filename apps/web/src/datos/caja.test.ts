import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import casos from '../../../../supabase/tests/casos_caja.json';
import { ID_SESION_CAJA } from './apiSimulada';
import { cajaLocal } from './caja';
import {
  MENSAJE_PRECIERRE,
  precerrarCaja,
  registrarCobro,
  registrarEntrega,
  registrarGasto,
} from './operaciones';
import { escenario, relojManual } from './pruebas';
import { Sincronizador } from './sync';
import type { GastoLocal, MovimientoServidor, PagoLocal, SesionCajaServidor } from './tipos';

async function preparar(opciones: Parameters<typeof escenario>[0] = {}) {
  const reloj = relojManual();
  const x = await escenario({ reloj, panelCajas: false, rol: 'cobrador', ...opciones });
  const entorno = { db: x.db, reloj, nuevoId: x.nuevoId };
  const sync = new Sincronizador({ db: x.db, api: x.api, reloj });
  const caja = async () => (await x.db.leerMeta<SesionCajaServidor>('sesion_caja'))!;
  const credito = x.datos.creditos[0]!;
  const cobrar = (monto: number) =>
    registrarCobro(entorno, {
      cliente_id: credito.cliente_id,
      credito_id: credito.id,
      partes: [{ metodo: 'efectivo', monto }],
    });
  return { ...x, reloj, entorno, sync, caja, cobrar };
}

describe('ecuación local', () => {
  it('coincide con la del servidor con los mismos datos', async () => {
    const x = await preparar();
    const sesion = { ...(await x.caja()), base_inicial: casos.base_inicial };
    await x.db.pagos.clear();
    await x.db.pagos.bulkAdd(
      casos.pagos.map(
        (p, i) =>
          ({
            id: `p${i}`,
            sesion_caja_id: sesion.id,
            monto: p.monto,
            metodo: p.metodo,
            cuenta_destino: p.cuenta_destino ?? null,
            anulado_en: p.anulado ? '2026-12-21T12:00:00Z' : null,
            estado_verificacion: p.rechazado ? 'rechazado' : 'no_aplica',
            estado: 'subido',
          }) as unknown as PagoLocal,
      ),
    );
    // Los gastos llegan del servidor con su aprobación; los movimientos, ya registrados.
    await x.db.guardarMeta(
      'gastos_servidor',
      casos.gastos.map((g, i) => ({
        id: `g${i}`,
        sesion_caja_id: sesion.id,
        monto: g.monto,
        requiere_aprobacion: !!g.requiere_aprobacion,
        aprobado_en: g.aprobado ? '2026-12-21T12:00:00Z' : null,
        rechazado: !!g.rechazado,
      })),
    );
    await x.db.guardarMeta(
      'movimientos_servidor',
      casos.movimientos.map(
        (m, i) => ({ ...m, id: `m${i}`, sesion_caja_id: sesion.id }) as MovimientoServidor,
      ),
    );
    expect((await cajaLocal(x.db, sesion)).ecuacion).toEqual(casos.esperado);
  });

  it('incluye lo que falta por enviar y coincide con el servidor después de enviarlo', async () => {
    const x = await preparar();
    await x.cobrar(3000);
    await registrarGasto(x.entorno, { categoria: 'gasolina', monto: 500 });
    await registrarEntrega(x.entorno, { monto: 1000 });
    const antes = (await cajaLocal(x.db, await x.caja())).ecuacion;
    await x.sync.sincronizar({ forzar: true, descargar: true });
    expect(await x.db.outbox.where('estado').equals('pendiente').count()).toBe(0);
    const despues = (await cajaLocal(x.db, await x.caja())).ecuacion;
    expect(despues).toEqual(antes);
    const servidor = x.api.caja.ecuacion(x.api.caja.sesiones[0]!);
    expect(despues).toEqual(servidor);
    // La entrega del cobrador no resta hasta que la confirmen.
    expect(despues.entregas_parciales).toBe(0);
    expect(x.api.recibidos.movimientos_caja).toHaveLength(1);
  });
});

describe('precierre desde el teléfono', () => {
  it('sin señal queda en cola, bloquea registros nuevos y se envía después de lo anterior', async () => {
    const x = await preparar();
    x.api.fallarProximas(100);
    await x.cobrar(2000);
    x.reloj.avanzar(1000);
    await precerrarCaja(x.entorno, 52_000);
    await expect(x.cobrar(1000)).rejects.toThrow(MENSAJE_PRECIERRE);
    await expect(registrarGasto(x.entorno, { categoria: 'gasolina', monto: 500 })).rejects.toThrow(
      MENSAJE_PRECIERRE,
    );
    await x.sync.sincronizar({ forzar: true });
    expect((await x.caja()).estado).toBe('precerrada');

    x.api.fallarProximas(0);
    x.reloj.avanzar(10 * 60_000);
    await x.sync.sincronizar({ forzar: true, descargar: true });
    expect(x.api.recibidos.pagos).toHaveLength(1);
    expect(x.api.recibidos.precierre).toHaveLength(1);
    const s = x.api.caja.sesiones.find((i) => i.id === ID_SESION_CAJA)!;
    expect([s.estado, s.declarado]).toEqual(['precerrada', 52_000]);
    expect((await x.caja()).estado).toBe('precerrada');
  });

  it('un gasto sobre el tope exige foto y queda por aprobar', async () => {
    const x = await preparar({ config: { tope_gasto_diario: 1000 } });
    await x.sync.sincronizar({ forzar: true, descargar: true });
    await expect(registrarGasto(x.entorno, { categoria: 'gasolina', monto: 1500 })).rejects.toThrow(
      'tope',
    );
    const g: GastoLocal = await registrarGasto(x.entorno, {
      categoria: 'gasolina',
      monto: 1500,
      foto: new Blob(['x'], { type: 'image/webp' }),
    });
    expect(g.requiere_aprobacion).toBe(true);
    expect((await cajaLocal(x.db, await x.caja())).ecuacion.gastos_aprobados).toBe(0);
  });
});
