import { describe, expect, it } from 'vitest';
import { repartirCobro } from '@kuadra/dominio';
import { ID_ORG, idRuta } from './apiSimulada';
import { textoComprobante } from './comprobante';
import { solicitudCredito } from './creditos';
import { deshacerCobro, registrarCobro } from './operaciones';
import { planDe } from './plantillas';
import type { Condiciones } from './plantillas';
import { escenario } from './pruebas';
import { cargarRecibo } from './recibo';
import { construirRuta } from './ruta';
import { saldoDe } from './saldo';
import { reemplazarEstado, Sincronizador } from './sync';
import { hoyISO } from './reloj';

const CONDICIONES: Condiciones = {
  modalidad: 'tasa_fija_capital',
  frecuencia: 'semanal',
  num_cuotas: 4,
  tasa_bp: 1000,
  dias_gracia: 0,
  mora_activa: false,
  excluir_domingos: true,
  excluir_festivos: true,
};

async function conDosCreditos() {
  const t = await escenario({ clientes: 8, rol: 'admin' });
  const primero = t.datos.creditos[0]!;
  const fecha = hoyISO(Date.now());
  const plan = planDe(CONDICIONES, 200_000, fecha).plan!;
  await t.api.rpc('crear_credito', {
    p: solicitudCredito({
      id: '00000000-0000-4000-8000-00000000c002',
      orgId: ID_ORG,
      clienteId: primero.cliente_id,
      rutaId: idRuta(1),
      plantillaId: null,
      condiciones: CONDICIONES,
      capital: 200_000,
      fechaInicio: fecha,
      plan,
      metodo: 'transferencia',
      sesionCajaId: null,
    }),
  });
  const bajar = async () => {
    await reemplazarEstado(t.db, await t.api.descargar_ruta(idRuta(1)));
  };
  await bajar();
  const fila = async () => {
    const { filas } = construirRuta({
      clientes: await t.db.clientes.toArray(),
      creditos: await t.db.creditos.toArray(),
      cuotas: await t.db.cuotas.toArray(),
      pagos: await t.db.pagos.toArray(),
      hoy: hoyISO(Date.now()),
      sesionCajaId: null,
    });
    return filas.find((f) => f.cliente.id === primero.cliente_id)!;
  };
  return { ...t, primero, fila, bajar };
}

describe('cliente con dos créditos', () => {
  it('la fila suma ambos y el cobro repartido sube completo con la misma referencia', async () => {
    const t = await conDosCreditos();
    const antes = await t.fila();
    expect(antes.creditos).toHaveLength(2);
    expect(antes.saldoTotal).toBe(antes.creditos[0]!.saldo + antes.creditos[1]!.saldo);
    const monto = antes.creditos[0]!.saldo + 1000;
    const { reparto } = repartirCobro(
      antes.creditos.map((c) => ({ creditoId: c.credito.id, cuotas: c.cuotas })),
      monto,
    );
    expect(reparto).toHaveLength(2);
    const { grupo_pago_id, pagos } = await registrarCobro(t, {
      cliente_id: t.primero.cliente_id,
      credito_id: t.primero.id,
      saldoCredito: antes.saldoTotal,
      saldos: Object.fromEntries(antes.creditos.map((c) => [c.credito.id, c.saldo])),
      partes: reparto.map((r) => ({
        credito_id: r.creditoId,
        metodo: 'digital' as const,
        monto: r.monto,
        cuenta_destino: 'negocio' as const,
        banco: 'Nequi',
        referencia: 'UNA-SOLA',
        foto: new Blob(['x'], { type: 'image/webp' }),
      })),
    });
    expect(new Set(pagos.map((p) => p.client_created_at)).size).toBe(1);
    expect(new Set(pagos.map((p) => p.credito_id)).size).toBe(2);
    expect(pagos.filter((p) => p.comprobante_path)).toHaveLength(1);

    const recibo = (await cargarRecibo(t.db, grupo_pago_id))!.pdf;
    expect(recibo.partes).toHaveLength(1);
    expect(recibo.partes[0]!.monto).toBe(monto);
    expect(recibo.reparto).toHaveLength(2);
    expect(recibo.saldo).toBe(antes.saldoTotal - monto);
    expect(textoComprobante(recibo)).toContain('Abono al crédito de');

    const sync = new Sincronizador({ db: t.db, api: t.api, enLinea: () => true });
    const r = await sync.sincronizar({ forzar: true });
    expect(r.rechazados).toBe(0);
    expect(t.api.recibidos.pagos).toHaveLength(2);
    expect((await t.fila()).saldoTotal).toBe(antes.saldoTotal - monto);

    await deshacerCobro(t, t.api, grupo_pago_id, 'Monto equivocado');
    await t.bajar();
    expect((await t.fila()).saldoTotal).toBe(antes.saldoTotal);
  });

  it('no deja abonar a un crédito más de lo que debe', async () => {
    const t = await conDosCreditos();
    const antes = await t.fila();
    const [a] = antes.creditos;
    await expect(
      registrarCobro(t, {
        cliente_id: t.primero.cliente_id,
        credito_id: a!.credito.id,
        saldoCredito: antes.saldoTotal,
        saldos: { [a!.credito.id]: a!.saldo },
        partes: [{ metodo: 'efectivo', monto: a!.saldo + 1 }],
      }),
    ).rejects.toThrow('supera');
    expect(await t.db.pagos.filter((p) => p.estado === 'pendiente').count()).toBe(0);
  });

  it('la oficina reparte en dos llamadas con el mismo grupo y referencia', async () => {
    const t = await conDosCreditos();
    const antes = await t.fila();
    for (const [i, c] of antes.creditos.entries()) {
      await t.api.rpc('registrar_pago_oficina', {
        p: {
          id: `00000000-0000-4000-8000-0000000000f${i}`,
          org_id: ID_ORG,
          credito_id: c.credito.id,
          metodo: 'digital',
          monto: 1000,
          banco: 'Nequi',
          referencia: 'OFI-2',
          grupo_pago_id: '00000000-0000-4000-8000-0000000000aa',
        },
      });
    }
    await t.bajar();
    const fila = await t.fila();
    expect(fila.saldoTotal).toBe(antes.saldoTotal - 2000);
    expect(fila.creditos.map((c) => saldoDe(c.cuotas)).reduce((s, x) => s + x, 0)).toBe(
      fila.saldoTotal,
    );
  });
});
