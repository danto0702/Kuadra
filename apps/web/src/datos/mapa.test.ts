import { describe, expect, it, vi } from 'vitest';
import { ErrorApi } from './api';
import { conSeleccion, fusionarOrden, moverParada } from './mapa';
import { fijarUbicacion, modificarPlan, PLAN_VACIO, registrarCobro } from './operaciones';
import { escenario, relojManual } from './pruebas';
import { construirRuta, paradasDeHoy } from './ruta';
import { reemplazarEstado, Sincronizador } from './sync';
import type { PlanLocal, PlanVisitas } from './tipos';
import { idRuta } from './apiSimulada';

async function armar(opciones: Parameters<typeof escenario>[0] = {}) {
  const reloj = relojManual();
  const esc = await escenario({ reloj, clientes: 12, ...opciones });
  const entorno = { db: esc.db, reloj, nuevoId: esc.nuevoId };
  const sync = new Sincronizador({ db: esc.db, api: esc.api, reloj, enLinea: () => true });
  const hoy = '2026-12-21';
  const ruta = async (plan?: PlanVisitas | null) =>
    construirRuta({
      clientes: await esc.db.clientes.toArray(),
      creditos: await esc.db.creditos.toArray(),
      cuotas: await esc.db.cuotas.toArray(),
      pagos: await esc.db.pagos.toArray(),
      hoy,
      sesionCajaId: null,
      plan,
    }).filas;
  const planLocal = () => esc.db.leerMeta<PlanLocal | null>('plan_ruta');
  const enCola = async () => (await esc.db.outbox.toArray()).map((i) => i.tabla);
  return { ...esc, reloj, entorno, sync, hoy, ruta, planLocal, enCola };
}

const conOrden = (orden: string[]) => (p: PlanVisitas) => ({ ...p, orden });

describe('orden en construirRuta', () => {
  it('sin plan queda igual que antes y sin números', async () => {
    const t = await armar();
    const normal = await t.ruta();
    const vacio = await t.ruta(PLAN_VACIO);
    expect(vacio.map((f) => f.cliente.id)).toEqual(normal.map((f) => f.cliente.id));
    expect(vacio.every((f) => f.parada === null)).toBe(true);
  });

  it('pone primero las paradas de hoy en el orden guardado y numeradas', async () => {
    const t = await armar();
    const normal = await t.ruta();
    const hoyIds = paradasDeHoy(normal, null, t.hoy).map((f) => f.cliente.id);
    const invertido = [...hoyIds].reverse();
    const filas = await t.ruta({ ...PLAN_VACIO, orden: invertido });
    expect(filas.slice(0, hoyIds.length).map((f) => f.cliente.id)).toEqual(invertido);
    expect(filas.slice(0, hoyIds.length).map((f) => f.parada)).toEqual(
      invertido.map((_, i) => i + 1),
    );
    expect(filas.slice(hoyIds.length).map((f) => f.cliente.id)).toEqual(
      normal.map((f) => f.cliente.id).filter((id) => !hoyIds.includes(id)),
    );
  });

  it('la selección del día quita e incluye; la de otro día no cuenta', async () => {
    const t = await armar();
    const filas = await t.ruta();
    const hoyIds = paradasDeHoy(filas, null, t.hoy).map((f) => f.cliente.id);
    const dentro = filas.find((f) => hoyIds.includes(f.cliente.id))!;
    const fuera = filas.find((f) => !hoyIds.includes(f.cliente.id))!;
    let plan = conSeleccion(PLAN_VACIO, t.hoy, dentro, false);
    plan = conSeleccion(plan, t.hoy, fuera, true);
    const nuevas = paradasDeHoy(filas, plan, t.hoy).map((f) => f.cliente.id);
    expect(nuevas).not.toContain(dentro.cliente.id);
    expect(nuevas).toContain(fuera.cliente.id);
    expect(paradasDeHoy(filas, plan, '2026-12-22').map((f) => f.cliente.id)).toEqual(hoyIds);
  });

  it('mover y fusionar respetan el lugar de las paradas de otros días', () => {
    expect(fusionarOrden(['a', 'x', 'b'], ['b', 'a', 'c'])).toEqual(['b', 'x', 'a', 'c']);
    const plan = { ...PLAN_VACIO, orden: ['a', 'x', 'b'] };
    expect(moverParada(plan, ['a', 'b'], 'b', -1).orden).toEqual(['b', 'x', 'a']);
    expect(moverParada(plan, ['a', 'b'], 'a', -1)).toBe(plan);
  });
});

describe('cola del mapa', () => {
  it('un plan nuevo reemplaza al pendiente, con id nuevo', async () => {
    const t = await armar();
    const [a, b] = t.datos.clientes.map((c) => c.id) as [string, string];
    await modificarPlan(t.entorno, conOrden([a, b]));
    const primero = (await t.db.outbox.toArray())[0]!;
    await modificarPlan(t.entorno, conOrden([b, a]));
    const cola = await t.db.outbox.toArray();
    expect(cola).toHaveLength(1);
    expect(cola[0]!.clave).not.toBe(primero.clave);
    expect(cola[0]!.seq).not.toBe(primero.seq);
    expect((await t.planLocal())?.plan.orden).toEqual([b, a]);
  });

  it('el que iba en camino no marca como enviado al que lo reemplazó', async () => {
    const t = await armar();
    const [a, b] = t.datos.clientes.map((c) => c.id) as [string, string];
    await modificarPlan(t.entorno, conOrden([a, b]));
    const original = t.api.rpc.bind(t.api);
    let reemplazado = false;
    vi.spyOn(t.api, 'rpc').mockImplementation(async (nombre, args) => {
      const r = await original(nombre, args);
      if (nombre === 'guardar_plan_ruta' && !reemplazado) {
        reemplazado = true;
        t.reloj.avanzar(1000);
        await modificarPlan(t.entorno, conOrden([b, a]));
      }
      return r;
    });
    await t.sync.sincronizar({ descargar: true });
    const cola = await t.db.outbox.toArray();
    expect(cola.map((i) => i.estado)).toEqual(['pendiente']);
    expect((await t.planLocal())?.plan.orden).toEqual([b, a]);
    await t.sync.sincronizar({ descargar: true });
    expect(await t.db.outbox.count()).toBe(0);
    expect((await t.planLocal())?.plan.orden).toEqual([b, a]);
  });

  it('una descarga conserva el plan y la ubicación que aún no se han enviado', async () => {
    const t = await armar();
    const sin = t.datos.clientes.find((c) => c.lat === null)!;
    await modificarPlan(t.entorno, conOrden([sin.id]));
    await fijarUbicacion(t.entorno, sin.id, { lat: 4.65, lng: -74.06 });
    await reemplazarEstado(t.db, await t.api.descargar_ruta(idRuta(1)));
    expect((await t.planLocal())?.plan.orden).toEqual([sin.id]);
    expect(await t.db.clientes.get(sin.id)).toMatchObject({ lat: 4.65, lng: -74.06 });
    await t.sync.sincronizar({ descargar: true });
    expect(await t.db.outbox.count()).toBe(0);
    expect(await t.db.clientes.get(sin.id)).toMatchObject({ lat: 4.65, lng: -74.06 });
    expect((await t.planLocal())?.plan.orden).toEqual([sin.id]);
  });

  it('si el servidor tiene uno más reciente, se toma el del servidor', async () => {
    const t = await armar();
    const [a, b] = t.datos.clientes.map((c) => c.id) as [string, string];
    await modificarPlan(t.entorno, conOrden([a, b]));
    t.reloj.avanzar(60_000);
    await t.api.rpc('guardar_plan_ruta', {
      p: {
        ruta_id: idRuta(1),
        plan: { ...PLAN_VACIO, orden: [b, a] },
        cliente_en: new Date(t.reloj.ahora()).toISOString(),
      },
    });
    await t.sync.sincronizar();
    expect((await t.planLocal())?.plan.orden).toEqual([b, a]);
    expect(await t.db.leerMeta<string[]>('avisos_mapa')).toHaveLength(1);
  });

  it('los pagos se envían antes y un rechazo del mapa no los frena ni queda como rechazado', async () => {
    const t = await armar({ rol: 'cobrador' });
    const sin = t.datos.clientes.find((c) => c.lat === null)!;
    await fijarUbicacion(t.entorno, sin.id, { lat: 4.65, lng: -74.06 });
    const credito = t.datos.creditos[0]!;
    await registrarCobro(t.entorno, {
      cliente_id: credito.cliente_id,
      credito_id: credito.id,
      partes: [{ metodo: 'efectivo', monto: 1000 }],
    });
    const original = t.api.rpc.bind(t.api);
    const orden: string[] = [];
    vi.spyOn(t.api, 'rpc').mockImplementation(async (nombre, args) => {
      if (nombre === 'fijar_ubicacion_cliente') {
        orden.push('ubicacion');
        throw new ErrorApi(403, 'El cliente ya tiene ubicacion', '42501');
      }
      return original(nombre, args);
    });
    const insertar = t.api.insertar.bind(t.api);
    vi.spyOn(t.api, 'insertar').mockImplementation(async (tabla, filas) => {
      orden.push(tabla);
      return insertar(tabla, filas);
    });
    await t.sync.sincronizar();
    expect(orden).toEqual(['pagos', 'ubicacion']);
    expect(await t.db.outbox.where('estado').equals('rechazado').count()).toBe(0);
    expect(await t.db.outbox.count()).toBe(0);
    expect((await t.db.clientes.get(sin.id))?.lat).toBeNull();
    expect((await t.db.leerMeta<string[]>('avisos_mapa'))![0]).toMatch(/ubicación/);
  });

  it('un servidor sin las funciones del mapa conserva el cambio y no impide descargar', async () => {
    const t = await armar();
    await modificarPlan(t.entorno, conOrden([t.datos.clientes[0]!.id]));
    const original = t.api.rpc.bind(t.api);
    vi.spyOn(t.api, 'rpc').mockImplementation(async (nombre, args) => {
      if (nombre === 'guardar_plan_ruta') throw new ErrorApi(404, 'no existe', 'PGRST202');
      return original(nombre, args);
    });
    const r = await t.sync.sincronizar({ descargar: true });
    expect(r.descargado).toBe(true);
    expect(await t.enCola()).toEqual(['plan_ruta']);
  });

  it('el cobrador no cambia una ubicación; la administradora sí y solo queda la última', async () => {
    const cobrador = await armar({ rol: 'cobrador' });
    await cobrador.db.guardarMeta('contexto', { ...cobrador.contexto, rol: 'cobrador' });
    const con = cobrador.datos.clientes.find((c) => c.lat !== null)!;
    await expect(fijarUbicacion(cobrador.entorno, con.id, { lat: 4, lng: -74 })).rejects.toThrow(
      /ya tiene ubicación/,
    );

    const admin = await armar();
    await admin.db.guardarMeta('contexto', { ...admin.contexto, rol: 'admin' });
    await fijarUbicacion(admin.entorno, con.id, { lat: 4, lng: -74 });
    await fijarUbicacion(admin.entorno, con.id, { lat: 4.5, lng: -74.5 });
    expect((await admin.db.outbox.toArray()).map((i) => i.fila.p_lat)).toEqual([4.5]);
    await expect(fijarUbicacion(admin.entorno, con.id, { lat: 91, lng: 0 })).rejects.toThrow();
  });
});
