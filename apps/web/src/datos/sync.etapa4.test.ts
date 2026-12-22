import { describe, expect, it, vi } from 'vitest';
import { ApiSimulada, ID_ORG, idRuta } from './apiSimulada';
import { registrarCobro } from './operaciones';
import { dbNueva } from './pruebas';
import { construirRuta } from './ruta';
import { reemplazarEstado, Sincronizador } from './sync';
import { hoyISO } from './reloj';

async function preparar() {
  const db = dbNueva();
  const api = new ApiSimulada({ clientes: 8 });
  await api.accesoCorreo('admin@demo.example', 'demo-kuadra');
  const datos = await api.descargar_ruta(idRuta(1));
  await db.guardarMeta('contexto', {
    org_id: ID_ORG,
    ruta_id: idRuta(1),
    perfil_id: 'p',
    rol: 'cobrador',
  });
  await reemplazarEstado(db, datos);
  const sync = new Sincronizador({ db, api, enLinea: () => true });
  const credito = datos.creditos[0]!;
  const cobrar = () =>
    registrarCobro(
      { db },
      {
        cliente_id: credito.cliente_id,
        credito_id: credito.id,
        partes: [
          {
            metodo: 'digital',
            monto: 5000,
            cuenta_destino: 'negocio',
            banco: 'Nequi',
            referencia: 'FOTO-1',
            foto: new Blob(['x'], { type: 'image/webp' }),
          },
        ],
      },
    );
  return { db, api, sync, credito, cobrar };
}

describe('fase 2: fotos', () => {
  it('sube la foto después del pago, con la ruta del contrato', async () => {
    const t = await preparar();
    const { pagos } = await t.cobrar();
    const path = `${ID_ORG}/pagos/${pagos[0]!.id}.webp`;
    const orden: string[] = [];
    const subir = t.api.subirArchivo.bind(t.api);
    vi.spyOn(t.api, 'subirArchivo').mockImplementation(async (p, b) => {
      orden.push(`foto tras ${t.api.recibidos.pagos.length} pagos`);
      await subir(p, b);
    });
    await t.sync.sincronizar();
    expect(t.api.recibidos.pagos[0]!.comprobante_path).toBe(path);
    expect(orden).toEqual(['foto tras 1 pagos']);
    expect(t.api.archivos.has(path)).toBe(true);
    expect(await t.db.fotos.count()).toBe(0);
  });

  it('si la subida falla se reintenta sin repetir el pago', async () => {
    const t = await preparar();
    await t.cobrar();
    const subir = vi
      .spyOn(t.api, 'subirArchivo')
      .mockRejectedValueOnce(new (await import('./api')).ErrorApi(0, 'Sin conexión'));
    await t.sync.sincronizar();
    expect(await t.db.fotos.count()).toBe(1);
    await t.sync.sincronizar({ forzar: true });
    expect(await t.db.fotos.count()).toBe(0);
    expect(subir).toHaveBeenCalledTimes(2);
    expect(t.api.recibidos.pagos).toHaveLength(1);
  });
});

describe('novedades de la oficina', () => {
  it('un pago de oficina marca al cliente y un rechazo restaura el saldo', async () => {
    const t = await preparar();
    const ruta = async () => {
      const d = {
        clientes: await t.db.clientes.toArray(),
        creditos: await t.db.creditos.toArray(),
        cuotas: await t.db.cuotas.toArray(),
        pagos: await t.db.pagos.toArray(),
      };
      return construirRuta({ ...d, hoy: hoyISO(Date.now()), sesionCajaId: 'otra' });
    };
    const fila = async () => (await ruta()).filas.find((f) => f.credito?.id === t.credito.id)!;
    const antes = (await fila()).saldoTotal;
    await t.api.rpc('registrar_pago_oficina', {
      p: {
        id: 'oficina-1',
        credito_id: t.credito.id,
        metodo: 'digital',
        monto: 5000,
        banco: 'Nequi',
        referencia: 'OF-9',
      },
    });
    expect(await t.sync.revisarNovedades()).toBe(true);
    expect((await fila()).saldoTotal).toBe(antes - 5000);
    expect((await fila()).cobradoHoy).toBe(5000);
    expect((await ruta()).resumen.cobrado).toBe(0);

    await t.cobrar();
    await t.sync.sincronizar();
    const pago = t.api.recibidos.pagos[0]!;
    await t.api.rpc('verificar_pago', {
      p_pago_id: pago.id,
      p_aprobar: false,
      p_motivo: 'No ingresó al banco',
    });
    expect(await t.sync.revisarNovedades()).toBe(true);
    expect((await fila()).saldoTotal).toBe(antes - 5000);
    const rechazos = await t.db.leerMeta<Array<{ motivo: string }>>('rechazos');
    expect(rechazos).toEqual([expect.objectContaining({ motivo: 'No ingresó al banco' })]);
    expect(await t.sync.revisarNovedades()).toBe(false);
  });
});
