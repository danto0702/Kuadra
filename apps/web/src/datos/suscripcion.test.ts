import { describe, expect, it } from 'vitest';
import { ApiSimulada, ID_ORG, idRuta } from './apiSimulada';
import { registrarCobro, registrarGasto, registrarNovedad } from './operaciones';
import { dbNueva } from './pruebas';
import { avisoSuscripcion, colaPausada, haySinSubir } from './suscripcion';
import type { Suscripcion } from './suscripcion';
import { reemplazarEstado, Sincronizador } from './sync';

async function preparar() {
  const db = dbNueva();
  const api = new ApiSimulada({ clientes: 8 });
  await api.acceso('demo', '123456');
  const datos = await api.descargar_ruta(idRuta(1));
  await db.guardarMeta('contexto', {
    org_id: ID_ORG,
    ruta_id: idRuta(1),
    perfil_id: datos.pagos_sesion[0]?.cobrador_id ?? 'p',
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
            referencia: 'PAUSA-1',
            foto: new Blob(['x'], { type: 'image/webp' }),
          },
        ],
      },
    );
  return { db, api, sync, credito, cobrar };
}

describe('cola con el plan en solo lectura', () => {
  it('se pausa sin rechazar ni borrar nada y se envía completa al reactivar', async () => {
    const t = await preparar();
    await t.cobrar();
    await registrarGasto({ db: t.db }, { categoria: 'gasolina', monto: 8000 });
    await registrarNovedad(
      { db: t.db },
      { cliente_id: t.credito.cliente_id, tipo: 'no_encontrado', nota: 'Cerrado' },
    );
    const antes = await t.db.outbox.count();
    t.api.suscripcion.poner('solo_lectura');

    const r = await t.sync.sincronizar({ forzar: true });
    expect(r.pausada).toBe(true);
    expect(r.rechazados).toBe(0);
    expect(r.subidos).toBe(0);
    expect(await colaPausada(t.db)).toBe(true);
    expect(await haySinSubir(t.db)).toBe(true);
    expect(await t.db.outbox.count()).toBe(antes);
    expect(await t.db.outbox.where('estado').equals('rechazado').count()).toBe(0);
    expect(await t.db.pagos.filter((p) => p.estado === 'rechazado').count()).toBe(0);
    expect(await t.db.fotos.count()).toBe(1);

    // Otro ciclo sigue descargando y no insiste ni marca nada.
    const otro = await t.sync.sincronizar({ forzar: true, descargar: true });
    expect(otro.descargado).toBe(true);
    expect(await t.db.outbox.count()).toBe(antes);

    t.api.suscripcion.poner('activa');
    await t.sync.sincronizar({ forzar: true });
    await t.sync.sincronizar({ forzar: true });
    expect(await colaPausada(t.db)).toBe(false);
    expect(await t.db.outbox.count()).toBe(0);
    expect(await t.db.fotos.count()).toBe(0);
    expect(t.api.recibidos.pagos).toHaveLength(1);
    expect(t.api.recibidos.gastos).toHaveLength(1);
    expect(t.api.recibidos.novedades_cliente).toHaveLength(1);
  });

  it('un servidor sin suscripción deja registrar todo', async () => {
    const t = await preparar();
    await t.db.meta.delete('suscripcion');
    await t.cobrar();
    const r = await t.sync.sincronizar({ forzar: true });
    expect(r.pausada).toBe(false);
    expect(await t.db.outbox.count()).toBe(0);
  });
});

describe('avisos del plan', () => {
  const base = (s: Partial<Suscripcion>) =>
    ({
      estado: 'prueba',
      tipo: 'prueba',
      vigente_hasta: '2026-12-31',
      solo_lectura_desde: '2027-01-04',
      ...s,
    }) as Suscripcion;

  it('solo avisa cuando hace falta', () => {
    expect(avisoSuscripcion(undefined, '2026-12-21')).toBeNull();
    expect(avisoSuscripcion(base({}), '2026-12-21')).toBeNull();
    expect(avisoSuscripcion(base({}), '2026-12-26')?.tipo).toBe('prueba');
    expect(avisoSuscripcion(base({ estado: 'activa', tipo: 'pagada' }), '2026-12-30')).toBeNull();
    expect(avisoSuscripcion(base({ estado: 'gracia' }), '2027-01-01')?.tipo).toBe('gracia');
    expect(
      avisoSuscripcion(base({ estado: 'solo_lectura', solo_lectura: true }), '2027-01-05')?.tipo,
    ).toBe('solo_lectura');
  });
});
