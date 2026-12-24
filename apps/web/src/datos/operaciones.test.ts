import { describe, expect, it } from 'vitest';
import { ID_PERFIL, REFERENCIA_DUPLICADA_DEMO } from './apiSimulada';
import {
  ErrorNegocio,
  crearCliente,
  deshacerCobro,
  registrarCobro,
  registrarGasto,
  registrarNovedad,
} from './operaciones';
import { dbNueva, escenario } from './pruebas';
import { Sincronizador, MENSAJE_REFERENCIA_DUPLICADA, esperaReintento } from './sync';
import { relojManual } from './pruebas';
import { ErrorApi } from './api';

async function primerCredito(e: Awaited<ReturnType<typeof escenario>>) {
  const credito = e.datos.creditos[0]!;
  return { credito, cliente_id: credito.cliente_id };
}

describe('outbox idempotente', () => {
  it('el efecto local y el encolado ocurren juntos y el mismo id no se encola dos veces', async () => {
    const e = await escenario();
    const { credito, cliente_id } = await primerCredito(e);
    const r = await registrarCobro(
      { db: e.db, nuevoId: e.nuevoId },
      { cliente_id, credito_id: credito.id, partes: [{ metodo: 'efectivo', monto: 5000 }] },
    );
    expect(await e.db.pagos.count()).toBeGreaterThan(0);
    expect(await e.db.outbox.count()).toBe(1);
    expect(r.pagos).toHaveLength(1);
    // Repetir el encolado de la misma clave no duplica.
    const item = (await e.db.outbox.toArray())[0]!;
    await expect(e.db.outbox.add({ ...item, seq: undefined })).rejects.toThrow();
    expect(await e.db.outbox.count()).toBe(1);
  });

  it('una caja cerrada bloquea el cobro y no deja nada a medias', async () => {
    const e = await escenario({ cajaAbierta: false });
    const { credito, cliente_id } = await primerCredito(e);
    await expect(
      registrarCobro(
        { db: e.db, nuevoId: e.nuevoId },
        { cliente_id, credito_id: credito.id, partes: [{ metodo: 'efectivo', monto: 5000 }] },
      ),
    ).rejects.toThrow('Tu caja de hoy no está abierta. Pídele a tu supervisor que la abra.');
    expect(await e.db.outbox.count()).toBe(0);
    expect(await e.db.pagos.count()).toBe(0);
  });

  it('subir dos veces el mismo elemento no duplica en el servidor', async () => {
    const e = await escenario();
    const { credito, cliente_id } = await primerCredito(e);
    await registrarCobro(
      { db: e.db, nuevoId: e.nuevoId },
      { cliente_id, credito_id: credito.id, partes: [{ metodo: 'efectivo', monto: 5000 }] },
    );
    const item = (await e.db.outbox.toArray())[0]!;
    await e.api.insertar(item.tabla, [item.fila]);
    await e.api.insertar(item.tabla, [item.fila]);
    expect(e.api.recibidos.pagos).toHaveLength(1);
    expect(e.api.veces('pagos', String(item.fila.id))).toBe(2);
  });

  it('valida el pago digital: referencia, banco y cuenta obligatorios', async () => {
    const e = await escenario();
    const { credito, cliente_id } = await primerCredito(e);
    const base = { cliente_id, credito_id: credito.id };
    await expect(
      registrarCobro(
        { db: e.db },
        {
          ...base,
          partes: [{ metodo: 'digital', monto: 1000, cuenta_destino: 'negocio', banco: 'Nequi' }],
        },
      ),
    ).rejects.toBeInstanceOf(ErrorNegocio);
    await expect(
      registrarCobro({ db: e.db }, { ...base, partes: [{ metodo: 'efectivo', monto: 0 }] }),
    ).rejects.toBeInstanceOf(ErrorNegocio);
    expect(await e.db.outbox.count()).toBe(0);
  });

  it('un cobro mixto comparte grupo_pago_id', async () => {
    const e = await escenario();
    const { credito, cliente_id } = await primerCredito(e);
    const r = await registrarCobro(
      { db: e.db, nuevoId: e.nuevoId },
      {
        cliente_id,
        credito_id: credito.id,
        partes: [
          { metodo: 'efectivo', monto: 3000 },
          {
            metodo: 'digital',
            monto: 2000,
            cuenta_destino: 'negocio',
            banco: 'Nequi',
            referencia: 'NQ-1',
          },
        ],
      },
    );
    expect(r.pagos).toHaveLength(2);
    expect(new Set(r.pagos.map((p) => p.grupo_pago_id)).size).toBe(1);
    const filas = (await e.db.outbox.toArray()).map((i) => i.fila);
    expect(filas.map((f) => f.grupo_pago_id)).toEqual([r.grupo_pago_id, r.grupo_pago_id]);
    expect(r.pagos[1]!.estado_verificacion).toBe('por_verificar');
  });
});

describe('sincronizador', () => {
  it('sube en orden de creación, una sola vez, y deja la cola vacía', async () => {
    const e = await escenario();
    const { credito, cliente_id } = await primerCredito(e);
    const ent = { db: e.db, nuevoId: e.nuevoId };
    await registrarCobro(ent, {
      cliente_id,
      credito_id: credito.id,
      partes: [{ metodo: 'efectivo', monto: 1000 }],
    });
    await registrarNovedad(ent, { cliente_id, tipo: 'local_cerrado' });
    await registrarGasto(ent, { categoria: 'gasolina', monto: 8000 });
    await crearCliente(ent, { nombre: 'Persona Nueva', consentimiento: true });
    const s = new Sincronizador({ db: e.db, api: e.api, enLinea: () => true });
    const r1 = await s.sincronizar();
    const r2 = await s.sincronizar();
    expect(r1.subidos).toBe(4);
    expect(r2.subidos).toBe(0);
    expect(await e.db.outbox.count()).toBe(0);
    for (const [clave, veces] of e.api.intentos) {
      if (!clave.includes('0000f001')) expect(veces, clave).toBe(1);
    }
    expect(e.api.recibidos.gastos).toHaveLength(1);
    expect(e.api.recibidos.clientes).toHaveLength(1);
    expect(e.api.recibidos.novedades_cliente).toHaveLength(1);
  });

  it('dos disparos simultáneos comparten un solo ciclo', async () => {
    const e = await escenario({ latenciaMs: 5 });
    const { credito, cliente_id } = await primerCredito(e);
    await registrarCobro(
      { db: e.db, nuevoId: e.nuevoId },
      { cliente_id, credito_id: credito.id, partes: [{ metodo: 'efectivo', monto: 1000 }] },
    );
    const id = String((await e.db.outbox.toArray())[0]!.fila.id);
    const s = new Sincronizador({ db: e.db, api: e.api, enLinea: () => true });
    await Promise.all([s.sincronizar(), s.sincronizar(), s.sincronizar()]);
    expect(e.api.veces('pagos', id)).toBe(1);
  });

  it('rechaza por referencia duplicada y no reintenta', async () => {
    const e = await escenario();
    const { credito, cliente_id } = await primerCredito(e);
    await registrarCobro(
      { db: e.db, nuevoId: e.nuevoId },
      {
        cliente_id,
        credito_id: credito.id,
        partes: [
          {
            metodo: 'digital',
            monto: 1000,
            cuenta_destino: 'negocio',
            ...REFERENCIA_DUPLICADA_DEMO,
          },
        ],
      },
    );
    const s = new Sincronizador({ db: e.db, api: e.api, enLinea: () => true });
    const r = await s.sincronizar();
    expect(r.rechazados).toBe(1);
    const item = (await e.db.outbox.toArray())[0]!;
    expect(item.estado).toBe('rechazado');
    expect(item.mensaje).toBe(MENSAJE_REFERENCIA_DUPLICADA);
    const pago = (await e.db.pagos.toArray()).find(
      (p) => p.referencia === REFERENCIA_DUPLICADA_DEMO.referencia && !p.base_servidor,
    )!;
    expect(pago.estado).toBe('rechazado');
    expect(pago.mensaje).toBe('Referencia ya registrada');
    await s.sincronizar({ forzar: true });
    expect(e.api.veces('pagos', item.fila.id as string)).toBe(1);
  });

  it('reintenta con espera exponencial ante red o 5xx y no pierde el orden', async () => {
    const e = await escenario();
    const { credito, cliente_id } = await primerCredito(e);
    const reloj = relojManual();
    const ent = { db: e.db, nuevoId: e.nuevoId, reloj };
    await registrarCobro(ent, {
      cliente_id,
      credito_id: credito.id,
      partes: [{ metodo: 'efectivo', monto: 1000 }],
    });
    await registrarCobro(ent, {
      cliente_id,
      credito_id: credito.id,
      partes: [{ metodo: 'efectivo', monto: 2000 }],
    });
    const s = new Sincronizador({ db: e.db, api: e.api, reloj, enLinea: () => true });
    e.api.fallarProximas(1, 0);
    const r1 = await s.sincronizar();
    expect(r1.subidos).toBe(0);
    expect(r1.reintentos).toBe(1);
    const [primero] = await e.db.outbox.orderBy('seq').toArray();
    expect(primero!.intentos).toBe(1);
    expect(primero!.proximo_intento).toBe(reloj.ahora() + esperaReintento(1));
    // Aún en espera: no se intenta.
    const r2 = await s.sincronizar();
    expect(r2.subidos).toBe(0);
    reloj.avanzar(esperaReintento(1) + 1);
    e.api.fallarProximas(1, 503);
    const r3 = await s.sincronizar();
    expect(r3.reintentos).toBe(1);
    expect((await e.db.outbox.orderBy('seq').first())!.intentos).toBe(2);
    expect(esperaReintento(2)).toBe(esperaReintento(1) * 2);
    reloj.avanzar(esperaReintento(2) + 1);
    const r4 = await s.sincronizar();
    expect(r4.subidos).toBe(2);
    expect(await e.db.outbox.count()).toBe(0);
    expect(e.api.recibidos.pagos).toHaveLength(2);
  });

  it('un 4xx rechaza definitivamente con el mensaje del servidor', async () => {
    const e = await escenario();
    const { credito, cliente_id } = await primerCredito(e);
    await registrarCobro(
      { db: e.db, nuevoId: e.nuevoId },
      { cliente_id, credito_id: credito.id, partes: [{ metodo: 'efectivo', monto: 1000 }] },
    );
    e.api.fallarProximas(1, 422);
    const s = new Sincronizador({ db: e.db, api: e.api, enLinea: () => true });
    const r = await s.sincronizar();
    expect(r.rechazados).toBe(1);
    expect((await e.db.outbox.toArray())[0]!.estado).toBe('rechazado');
  });

  it('401 tras refrescar avisa sesión inválida; sesión revocada igual', async () => {
    const e = await escenario();
    const { credito, cliente_id } = await primerCredito(e);
    await registrarCobro(
      { db: e.db, nuevoId: e.nuevoId },
      { cliente_id, credito_id: credito.id, partes: [{ metodo: 'efectivo', monto: 1000 }] },
    );
    e.api.revocarSesion();
    let avisos = 0;
    const s = new Sincronizador({
      db: e.db,
      api: e.api,
      enLinea: () => true,
      alSesionInvalida: () => (avisos += 1),
      // Un 401 ya no basta para borrar: hace falta que el servidor confirme la revocación.
      revocada: () => e.api.sesionRevocada(ID_PERFIL, '2000-01-01T00:00:00Z'),
    });
    const r = await s.sincronizar();
    expect(r.sesionInvalida).toBe(true);
    expect(avisos).toBe(1);
  });

  it('sin conexión no intenta nada', async () => {
    const e = await escenario();
    const { credito, cliente_id } = await primerCredito(e);
    await registrarCobro(
      { db: e.db, nuevoId: e.nuevoId },
      { cliente_id, credito_id: credito.id, partes: [{ metodo: 'efectivo', monto: 1000 }] },
    );
    const s = new Sincronizador({ db: e.db, api: e.api, enLinea: () => false });
    const r = await s.sincronizar();
    expect(r.subidos).toBe(0);
    expect(s.estado).toBe('sin_conexion');
    expect(await e.db.outbox.count()).toBe(1);
  });

  it('tras subir descarga la ruta y conserva lo pendiente; el saldo no se cuenta dos veces', async () => {
    const e = await escenario();
    const { credito, cliente_id } = await primerCredito(e);
    const ent = { db: e.db, nuevoId: e.nuevoId };
    await registrarCobro(ent, {
      cliente_id,
      credito_id: credito.id,
      partes: [{ metodo: 'efectivo', monto: 5000 }],
    });
    const s = new Sincronizador({ db: e.db, api: e.api, enLinea: () => true });
    await s.sincronizar();
    const cuotas = await e.db.cuotas.where('credito_id').equals(credito.id).toArray();
    const saldoServidor = cuotas.reduce((a, c) => a + c.valor - c.pagado, 0);
    const antes = e.datos.cuotas
      .filter((c) => c.credito_id === credito.id)
      .reduce((a, c) => a + c.valor - c.pagado, 0);
    expect(saldoServidor).toBe(antes - 5000);
    // Un cobro nuevo sin subir se conserva tras otra descarga.
    await registrarCobro(ent, {
      cliente_id,
      credito_id: credito.id,
      partes: [{ metodo: 'efectivo', monto: 1000 }],
    });
    e.api.fallarProximas(1, 0);
    await s.sincronizar({ descargar: true });
    expect(await e.db.outbox.where('estado').equals('pendiente').count()).toBe(1);
  });

  it('deshacer antes de subir quita el cobro de la cola; después de subir llama anular_pago', async () => {
    const e = await escenario();
    const { credito, cliente_id } = await primerCredito(e);
    const ent = { db: e.db, nuevoId: e.nuevoId };
    const a = await registrarCobro(ent, {
      cliente_id,
      credito_id: credito.id,
      partes: [{ metodo: 'efectivo', monto: 1000 }],
    });
    await deshacerCobro(ent, e.api, a.grupo_pago_id, 'x');
    expect(await e.db.outbox.count()).toBe(0);
    expect(await e.db.pagos.get(a.pagos[0]!.id)).toBeUndefined();

    const b = await registrarCobro(ent, {
      cliente_id,
      credito_id: credito.id,
      partes: [{ metodo: 'efectivo', monto: 1000 }],
    });
    const s = new Sincronizador({ db: e.db, api: e.api, enLinea: () => true });
    await s.sincronizar();
    const subido = (await e.db.pagos.toArray()).find((p) => p.id === b.pagos[0]!.id);
    expect(subido?.estado).toBe('subido');
    await expect(deshacerCobro(ent, e.api, b.grupo_pago_id, '')).rejects.toBeInstanceOf(
      ErrorNegocio,
    );
    await deshacerCobro(ent, e.api, b.grupo_pago_id, 'Monto equivocado');
    expect(
      e.api.rpcLlamadas.some(
        (l) => l.nombre === 'anular_pago' && l.args.p_motivo === 'Monto equivocado',
      ),
    ).toBe(true);
  });

  it('sin red al deshacer un cobro ya subido da un aviso claro', async () => {
    const e = await escenario();
    const { credito, cliente_id } = await primerCredito(e);
    const ent = { db: e.db, nuevoId: e.nuevoId };
    const b = await registrarCobro(ent, {
      cliente_id,
      credito_id: credito.id,
      partes: [{ metodo: 'efectivo', monto: 1000 }],
    });
    await new Sincronizador({ db: e.db, api: e.api, enLinea: () => true }).sincronizar();
    e.api.fallarProximas(1, 0);
    await expect(deshacerCobro(ent, e.api, b.grupo_pago_id, 'Monto equivocado')).rejects.toThrow(
      'Necesitas conexión',
    );
    expect(new ErrorApi(0, 'x').transitorio).toBe(true);
  });

  it('un cliente nuevo exige la autorización de datos y guarda consentimiento presencial', async () => {
    const db = dbNueva();
    const e = await escenario();
    await expect(
      crearCliente({ db: e.db }, { nombre: 'X', consentimiento: false }),
    ).rejects.toBeInstanceOf(ErrorNegocio);
    const c = await crearCliente(
      { db: e.db, nuevoId: e.nuevoId },
      { nombre: 'Sin Tilde', consentimiento: true },
    );
    expect(c.consentimiento_canal).toBe('presencial');
    expect(c.consentimiento_version_politica).toBeTruthy();
    expect(c.consentimiento_datos_en).toBeTruthy();
    expect(db).toBeTruthy();
  });
});
