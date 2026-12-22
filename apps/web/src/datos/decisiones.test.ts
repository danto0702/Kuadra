import { describe, expect, it, vi } from 'vitest';
import { ApiSimulada, ID_ORG } from './apiSimulada';
import { ColaDecisiones, PLAZO_DESHACER_MS } from './decisiones';
import { dbNueva } from './pruebas';
import type { ElementoBandeja } from './tipos';

async function preparar() {
  let ahora = Date.parse('2026-12-22T15:00:00Z');
  const reloj = { ahora: () => ahora };
  const db = dbNueva();
  const api = new ApiSimulada({ clientes: 12, bandeja: 4, reloj });
  await api.accesoCorreo('admin@demo.example', 'demo-kuadra');
  const lista = async () =>
    (await api.rpc('bandeja_verificacion', { p_org_id: ID_ORG })) as ElementoBandeja[];
  const alRechazar = vi.fn();
  const cola = new ColaDecisiones({ db, api, reloj, alRechazar });
  const pasar = (ms: number) => (ahora += ms);
  const enviadas = () => api.rpcLlamadas.filter((l) => l.nombre === 'verificar_pago');
  const items = await lista();
  const decidir = (i: number, aprobar: boolean, motivo?: string) =>
    cola.agregar({
      pago_id: items[i]!.pago.id,
      aprobar,
      motivo,
      cliente: items[i]!.cliente.nombre,
      monto: items[i]!.pago.monto,
    });
  return { db, api, reloj, cola, pasar, enviadas, items, decidir, lista, alRechazar };
}

describe('cola de decisiones', () => {
  it('no llama al servidor antes de 5 s y luego envía en orden', async () => {
    const t = await preparar();
    await t.decidir(0, true);
    await t.decidir(1, false, 'No ingresó al banco');
    t.pasar(PLAZO_DESHACER_MS - 1);
    await t.cola.procesar();
    expect(t.enviadas()).toHaveLength(0);
    t.pasar(1);
    await t.cola.procesar();
    expect(t.enviadas().map((l) => l.args.p_aprobar)).toEqual([true, false]);
    expect(t.enviadas()[1]!.args.p_motivo).toBe('No ingresó al banco');
    expect(await t.db.decisiones.count()).toBe(0);
    expect(t.cola.aplicadas.size).toBe(2);
    expect(t.alRechazar).toHaveBeenCalledTimes(1);
  });

  it('deshacer quita la última sin enviarla', async () => {
    const t = await preparar();
    await t.decidir(0, true);
    await t.decidir(1, true);
    expect((await t.cola.deshacer())?.pago_id).toBe(t.items[1]!.pago.id);
    t.pasar(PLAZO_DESHACER_MS);
    await t.cola.procesar();
    expect(t.enviadas().map((l) => l.args.p_pago_id)).toEqual([t.items[0]!.pago.id]);
    expect(await t.cola.deshacer()).toBeNull();
  });

  it('rechazar exige motivo', async () => {
    const t = await preparar();
    await expect(t.decidir(0, false, '  ')).rejects.toThrow('motivo');
    expect(await t.db.decisiones.count()).toBe(0);
  });

  it('tras recargar envía las vencidas y conserva las que aún tienen plazo', async () => {
    const t = await preparar();
    await t.decidir(0, true);
    t.pasar(PLAZO_DESHACER_MS - 1000);
    await t.decidir(1, true);
    t.pasar(1000);
    const recargada = new ColaDecisiones({ db: t.db, api: t.api, reloj: t.reloj });
    await recargada.procesar();
    expect(t.enviadas().map((l) => l.args.p_pago_id)).toEqual([t.items[0]!.pago.id]);
    expect(await t.db.decisiones.count()).toBe(1);
  });

  it('sin red conserva la decisión y reintenta; ya no se puede deshacer', async () => {
    const t = await preparar();
    await t.decidir(0, true);
    t.pasar(PLAZO_DESHACER_MS);
    t.api.fallarProximas(1, 0);
    await t.cola.procesar();
    expect((await t.db.decisiones.toArray())[0]!.intentos).toBe(1);
    expect(await t.cola.deshacer()).toBeNull();
    t.pasar(60_000);
    await t.cola.procesar();
    expect(await t.db.decisiones.count()).toBe(0);
    expect(await t.lista()).toHaveLength(t.items.length - 1);
  });

  it('un rechazo definitivo del servidor se informa y sale de la cola', async () => {
    const t = await preparar();
    await t.api.rpc('verificar_pago', { p_pago_id: t.items[0]!.pago.id, p_aprobar: true });
    await t.decidir(0, true);
    t.pasar(PLAZO_DESHACER_MS);
    await t.cola.procesar();
    expect(t.cola.ultimoError).toMatch(/No se pudo aprobar/);
    expect(await t.db.decisiones.count()).toBe(0);
  });
});
