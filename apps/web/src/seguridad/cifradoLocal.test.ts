import { screen, waitFor } from '@testing-library/react';
import Dexie, { liveQuery } from 'dexie';
import { describe, expect, it } from 'vitest';
import { ErrorApi } from '../datos/api';
import { ApiSimulada, ID_PERFIL } from '../datos/apiSimulada';
import { ColaDecisiones } from '../datos/decisiones';
import { KuadraDB } from '../datos/db';
import { leerFoto } from '../datos/imagen';
import { crearCliente, registrarCobro, registrarGasto } from '../datos/operaciones';
import { dbNueva, dbSinLlave, escenario, relojManual } from '../datos/pruebas';
import { Sincronizador } from '../datos/sync';
import { montarConSesion } from '../test/montar';
import { ServicioAcceso, ErrorSesionExistente } from './acceso';
import { CAMPO_CIFRADO, ErrorBaseBloqueada, ErrorFilaIlegible } from './cifradoLocal';
import { abrirBoveda, abrirConPrf, crearBoveda, envolverConPrf } from './cripto';

// El Blob de jsdom no sobrevive al clonado de fake-indexeddb; el de Node sí, como en un navegador.
const modulo = 'node:buffer';
const { Blob: BlobNativo } = (await import(/* @vite-ignore */ modulo)) as { Blob: typeof Blob };

type Fila = Record<string, unknown>;
const llaveNueva = () => crypto.getRandomValues(new Uint8Array(32));

/** IndexedDB sin Dexie: lo que de verdad queda guardado. */
function nativa<T>(nombre: string, obrar: (idb: IDBDatabase) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const abrir = indexedDB.open(nombre);
    abrir.onsuccess = () => {
      const r = obrar(abrir.result);
      r.onsuccess = () => {
        abrir.result.close();
        resolve(r.result);
      };
      r.onerror = () => reject(r.error);
    };
    abrir.onerror = () => reject(abrir.error);
  });
}
const crudas = (db: KuadraDB, tabla: string) =>
  nativa(db.name, (i) => i.transaction(tabla).objectStore(tabla).getAll() as IDBRequest<Fila[]>);
const ponerCruda = (db: KuadraDB, tabla: string, fila: Fila) =>
  nativa(db.name, (i) => i.transaction(tabla, 'readwrite').objectStore(tabla).put(fila));

/** Todo lo guardado como texto, incluidos los bytes interpretados como caracteres. */
async function volcado(db: KuadraDB): Promise<string> {
  const texto = (v: unknown): string => {
    if (ArrayBuffer.isView(v)) return new TextDecoder().decode(v as Uint8Array);
    if (v && typeof v === 'object') {
      return Object.entries(v)
        .map(([k, x]) => `${k}:${texto(x)}`)
        .join('|');
    }
    return String(v);
  };
  const partes = await Promise.all(db.tables.map(async (t) => texto(await crudas(db, t.name))));
  return partes.join('\n');
}

const BYTES = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
const foto = () => new Blob([BYTES], { type: 'image/jpeg' });

async function cobroDigital(e: Awaited<ReturnType<typeof escenario>>) {
  const credito = e.datos.creditos[0]!;
  return registrarCobro(e, {
    cliente_id: credito.cliente_id,
    credito_id: credito.id,
    partes: [
      {
        metodo: 'digital',
        monto: 7331,
        cuenta_destino: 'negocio',
        banco: 'Nequi',
        referencia: 'REFSECRETA77',
        foto: foto(),
      },
    ],
  });
}

describe('cifrado de la base local', () => {
  it('en ninguna tabla quedan en claro nombre, documento, teléfono, monto ni referencia', async () => {
    const e = await escenario();
    await crearCliente(e, {
      nombre: 'Zuleima Quiroz',
      apodo: 'ApodoSecreto',
      documento: '1098765001',
      telefono: '3009998877',
      consentimiento: true,
    });
    await cobroDigital(e);
    await registrarGasto(e, { categoria: 'otro', monto: 4321, nota: 'NotaSecreta', foto: foto() });
    await e.db.decisiones.put({
      pago_id: 'x',
      aprobar: true,
      motivo: null,
      cliente: 'Zuleima Quiroz',
      monto: 7331,
      orden: 1,
      vence_ms: 1,
      intentos: 0,
    });
    const nombre = e.datos.clientes[0]!.nombre;
    const todo = await volcado(e.db);
    for (const secreto of [
      nombre,
      e.datos.clientes[0]!.telefono!,
      'Zuleima',
      'ApodoSecreto',
      '1098765001',
      '3009998877',
      'REFSECRETA77',
      'NotaSecreta',
      '7331',
      '4321',
      'monto',
      'nombre',
    ]) {
      expect(todo, secreto).not.toContain(secreto);
    }
    for (const tabla of e.db.tables) {
      const indices = [tabla.schema.primKey, ...tabla.schema.indexes].map((i) => i.keyPath);
      for (const fila of await crudas(e.db, tabla.name)) {
        expect(Object.keys(fila).sort()).toEqual(
          expect.arrayContaining([CAMPO_CIFRADO, tabla.schema.primKey.keyPath as string]),
        );
        for (const k of Object.keys(fila)) {
          expect([...indices, CAMPO_CIFRADO]).toContain(k);
        }
      }
    }
    // Sí se leen con la llave.
    expect((await e.db.clientes.toArray()).map((c) => c.nombre)).toContain('Zuleima Quiroz');
  });

  it('ida y vuelta de cada operación, con autoincremento, undefined, null y bytes', async () => {
    const db = dbNueva();
    const item = (clave: string, estado = 'pendiente') => ({
      clave,
      tabla: 'pagos' as const,
      fila: { id: clave, monto: 5 },
      estado: estado as 'pendiente',
      intentos: 0,
      proximo_intento: 0,
      creado_ms: 1,
      mensaje: undefined,
    });
    const original = item('a');
    const copia = structuredClone(original);
    const seq = await db.outbox.add(original);
    expect(original).toEqual({ ...copia, seq });
    const leido = (await db.outbox.get(seq))!;
    expect(leido).toEqual({ ...copia, seq });
    expect('mensaje' in leido && leido.mensaje === undefined).toBe(true);

    const masa = [item('b'), item('c')];
    await db.outbox.bulkPut(masa);
    expect((await db.outbox.toArray()).map((x) => x.clave)).toEqual(['a', 'b', 'c']);
    expect(masa.every((x) => !(CAMPO_CIFRADO in x))).toBe(true);
    await db.outbox.put({ ...leido, intentos: 2 });
    expect((await db.outbox.get(seq))?.intentos).toBe(2);
    await db.outbox.update(seq, { mensaje: 'hola' });
    await db.outbox
      .where('clave')
      .equals('b')
      .modify((i) => {
        i.fila.extra = null;
      });
    expect((await db.outbox.where('clave').equals('b').first())?.fila).toEqual({
      id: 'b',
      monto: 5,
      extra: null,
    });
    expect((await db.outbox.where('estado').equals('pendiente').sortBy('creado_ms')).length).toBe(
      3,
    );
    expect((await db.outbox.orderBy('seq').reverse().toArray()).map((x) => x.clave)).toEqual([
      'c',
      'b',
      'a',
    ]);
    expect(
      (await db.outbox.filter((x) => x.mensaje === 'hola').toArray()).map((x) => x.seq),
    ).toEqual([seq]);
    expect(await db.outbox.filter((x) => x.fila.monto === 5).count()).toBe(3);
    const vistos: string[] = [];
    await db.outbox
      .where('tabla')
      .equals('pagos')
      .each((x) => void vistos.push(x.clave));
    expect(vistos).toEqual(['a', 'b', 'c']);
    expect((await db.outbox.bulkGet([seq!, 999])).map((x) => x?.clave)).toEqual(['a', undefined]);
    expect((await db.outbox.where('estado').anyOf('pendiente', 'subido').toArray()).length).toBe(3);

    await db.fotos.put({
      path: 'p',
      clave: 'pagos:a',
      datos: BYTES,
      tipo: 'image/jpeg',
      estado: 'pendiente',
      intentos: 0,
      proximo_intento: 0,
    });
    expect(Array.from((await db.fotos.get('p'))!.datos)).toEqual(Array.from(BYTES));
    await db.guardarMeta('nada', null);
    await db.guardarMeta('vacio', undefined);
    expect(await db.leerMeta('nada')).toBeNull();
    expect(await db.leerMeta('vacio')).toBeUndefined();
    // Un Blob se perdería en silencio al pasar por JSON: se rechaza.
    await expect(db.guardarMeta('blob', { x: foto() })).rejects.toThrow(/no puede guardar/);
  });

  it('sin llave no lee ni escribe; contar y borrar por llave funcionan', async () => {
    const e = await escenario();
    await cobroDigital(e);
    const { db } = e;
    const antes = await crudas(db, 'pagos');
    const id = String(antes[0]!.id);
    db.cerrarCifrado();
    for (const intento of [
      () => db.pagos.get(id),
      () => db.pagos.toArray(),
      () => db.pagos.filter(() => true).toArray(),
      () => db.pagos.put({ id: 'n', monto: 1 } as never),
      () => db.pagos.update(id, { monto: 1 }),
      () => db.outbox.add({ clave: 'z' } as never),
      () => db.guardarMeta('contexto', { nombre: 'x' }),
      () => registrarGasto(e, { categoria: 'otro', monto: 5 }),
    ]) {
      await expect(intento()).rejects.toBeInstanceOf(ErrorBaseBloqueada);
    }
    expect(await crudas(db, 'pagos')).toEqual(antes);
    expect(await db.pagos.count()).toBe(antes.length);
    await db.pagos.delete(id);
    await db.fotos.where('clave').equals(`pagos:${id}`).delete();
    expect(await db.fotos.count()).toBe(0);
    await db.cuotas.clear();
    expect(await db.cuotas.count()).toBe(0);
  });

  it('una fila alterada, de otra llave o movida de tabla falla', async () => {
    const db = dbSinLlave();
    const llave = llaveNueva();
    db.abrirCifrado(llave.slice());
    await db.plantillas.put({ id: 'p1', nombre: 'Uno' });
    const [fila] = await crudas(db, 'plantillas');
    const sobre = (fila![CAMPO_CIFRADO] as Uint8Array).slice();

    await ponerCruda(db, 'creditos', { ...fila!, id: 'p1' });
    await expect(db.creditos.get('p1')).rejects.toBeInstanceOf(ErrorFilaIlegible);

    sobre[sobre.length - 1]! ^= 1;
    await ponerCruda(db, 'plantillas', { ...fila!, [CAMPO_CIFRADO]: sobre });
    await expect(db.plantillas.get('p1')).rejects.toBeInstanceOf(ErrorFilaIlegible);
    await ponerCruda(db, 'plantillas', { id: 'p1', nombre: 'en claro' });
    await expect(db.plantillas.toArray()).rejects.toBeInstanceOf(ErrorFilaIlegible);

    await ponerCruda(db, 'plantillas', fila!);
    expect((await db.plantillas.get('p1'))?.nombre).toBe('Uno');
    db.abrirCifrado(llaveNueva());
    await expect(db.plantillas.get('p1')).rejects.toBeInstanceOf(ErrorFilaIlegible);
  });

  it('bloquear sobrescribe la llave con ceros', async () => {
    const db = dbSinLlave();
    const llaves: Uint8Array[] = [];
    const abrir = db.abrirCifrado.bind(db);
    db.abrirCifrado = (k) => {
      llaves.push(k);
      abrir(k);
    };
    const s = new ServicioAcceso(db, new ApiSimulada());
    await s.iniciarSesion('demo', '123456');
    expect(llaves[0]!.some((b) => b !== 0)).toBe(true);
    s.bloquear();
    expect(llaves[0]!.every((b) => b === 0)).toBe(true);
    expect(db.bloqueada).toBe(true);
    await s.desbloquear('123456');
    expect(db.bloqueada).toBe(false);
    await s.borrarTodo();
    expect(llaves[1]!.every((b) => b === 0)).toBe(true);
  });

  it('PIN y huella (PRF) abren la misma llave local', async () => {
    const tokens = { access_token: 'a', refresh_token: 'r' };
    const perfil = { usuario: 'demo', perfil_id: ID_PERFIL, nombre: 'Demo' };
    const b = await crearBoveda('123456', tokens, perfil, 'x');
    const prf = llaveNueva();
    const conBio = await envolverConPrf(b.registro, '123456', prf, {
      id_credencial: 'c',
      sal_prf: 's',
    });
    const porPin = await abrirBoveda(conBio, '123456');
    const porHuella = await abrirConPrf(conBio, prf);
    expect(porPin.llaveLocal).toHaveLength(32);
    expect(porPin.llaveLocal).toEqual(b.llaveLocal);
    expect(porHuella.llaveLocal).toEqual(b.llaveLocal);
    expect(porPin.dek.extractable).toBe(false);
  });

  it('crear sesión limpia restos ilegibles y nunca pisa una sesión guardada', async () => {
    const e = await escenario();
    const s = new ServicioAcceso(e.db, e.api);
    await s.iniciarSesion('demo', '123456');
    expect(await e.db.clientes.count()).toBe(0);
    await e.db.guardarMeta('contexto', e.contexto);
    await expect(s.iniciarSesion('demo', '123456')).rejects.toBeInstanceOf(ErrorSesionExistente);
    s.bloquear();
    await s.desbloquear('123456');
    expect(await e.db.leerMeta('contexto')).toEqual(e.contexto);
  });
});

describe('fotos', () => {
  it('las de un cobro y un gasto suben con los mismos bytes y el mismo tipo', async () => {
    const e = await escenario();
    await cobroDigital(e);
    const gasto = await registrarGasto(e, { categoria: 'otro', monto: 500, foto: foto() });
    expect('foto' in (await e.db.gastos.get(gasto.id))!).toBe(false);
    expect(gasto.foto_recibo_path).toBeTruthy();
    await new Sincronizador({ db: e.db, api: e.api, enLinea: () => true }).sincronizar();
    const subidas = [...e.api.archivos.values()].filter((x) => typeof x !== 'string') as Blob[];
    expect(subidas).toHaveLength(2);
    for (const s of subidas) {
      expect(s.type).toBe('image/jpeg');
      expect(Array.from((await leerFoto(s)).datos)).toEqual(Array.from(BYTES));
    }
  });
});

describe('bloqueo de la app', () => {
  it('al bloquearse por inactividad la base queda sin llave', async () => {
    const { db } = await montarConSesion('/', { inactividadMs: 300 });
    await screen.findByRole('heading', { name: /Hola/ }, { timeout: 4000 });
    await waitFor(() => expect(db.bloqueada).toBe(true));
    await expect(db.clientes.toArray()).rejects.toBeInstanceOf(ErrorBaseBloqueada);
  });
});

describe('bloqueo con trabajo en curso', () => {
  it('a mitad de una sincronización no pierde ni duplica el pago', async () => {
    const e = await escenario();
    const llave = llaveNueva();
    await e.db.delete();
    await e.db.open();
    e.db.abrirCifrado(llave.slice());
    await e.db.guardarMeta('contexto', e.contexto);
    await e.db.guardarMeta('sesion_caja', e.datos.sesion_abierta);
    await cobroDigital(e);
    const insertar = e.api.insertar.bind(e.api);
    // El servidor recibe el pago y justo entonces se bloquea la app.
    e.api.insertar = async (tabla, filas) => {
      await insertar(tabla, filas);
      e.db.cerrarCifrado();
    };
    const sync = new Sincronizador({ db: e.db, api: e.api, enLinea: () => true });
    await expect(sync.sincronizar()).resolves.toMatchObject({ rechazados: 0 });
    expect(sync.estado).toBe('inactivo');
    expect(await e.db.outbox.count()).toBe(1);

    e.api.insertar = insertar;
    e.db.abrirCifrado(llave.slice());
    expect((await e.db.outbox.toArray())[0]?.estado).toBe('pendiente');
    await sync.sincronizar();
    expect(e.api.recibidos.pagos).toHaveLength(1);
    expect(await e.db.outbox.where('estado').equals('pendiente').count()).toBe(0);
    expect(
      (await e.db.pagos.toArray()).filter((p) => p.referencia === 'REFSECRETA77'),
    ).toHaveLength(1);
    expect(await e.db.fotos.count()).toBe(0);
  });

  it('la cola de decisiones termina en silencio y conserva la decisión', async () => {
    const db = dbSinLlave();
    const llave = llaveNueva();
    db.abrirCifrado(llave.slice());
    const api = new ApiSimulada();
    api.rpc = async () => {
      db.cerrarCifrado();
      throw new ErrorApi(0, 'sin red');
    };
    const reloj = relojManual();
    const cola = new ColaDecisiones({ db, api, reloj });
    await cola.agregar({ pago_id: 'p', aprobar: true, cliente: 'Ana', monto: 1 });
    reloj.avanzar(10_000);
    await expect(cola.procesar()).resolves.toBeUndefined();
    db.abrirCifrado(llave.slice());
    expect(await db.decisiones.count()).toBe(1);
    // No se sabe si el servidor la aplicó: ya no se deshace.
    expect(await cola.deshacer('p')).toBeNull();
    db.cerrarCifrado();
    await expect(cola.procesar()).resolves.toBeUndefined();
  });
});

describe('base previa en claro', () => {
  it('se cifra completa al desbloquear, sin perder el pago ni la foto pendientes, y sube', async () => {
    // Datos tal como los dejaba la versión anterior: esquema 3, sin cifrar y con Blob.
    const origen = await escenario();
    await cobroDigital(origen);
    const nombre = `previa-${Math.random().toString(36).slice(2)}`;
    const vieja = new Dexie(nombre);
    vieja.version(3).stores({
      clientes: 'id, ruta_id, nombre_n, apodo_n, documento_n',
      creditos: 'id, cliente_id',
      cuotas: 'id, credito_id, vencimiento',
      plantillas: 'id',
      sesion: 'id',
      pagos: 'id, grupo_pago_id, cliente_id, credito_id, estado',
      gastos: 'id, estado',
      novedades: 'id, cliente_id, estado',
      outbox: '++seq, &clave, estado, tabla',
      meta: 'clave',
      fotos: 'path, estado, clave',
      decisiones: 'pago_id, orden',
      movimientos: 'id, estado',
    });
    for (const t of origen.db.tables) {
      if (t.name === 'fotos' || t.name === 'sesion') continue;
      await vieja.table(t.name).bulkPut(await t.toArray());
    }
    const [f] = await origen.db.fotos.toArray();
    const { datos, tipo, ...resto } = f!;
    await vieja
      .table('fotos')
      .put({ ...resto, blob: new BlobNativo([datos as Uint8Array<ArrayBuffer>], { type: tipo }) });
    const api = origen.api;
    const registro = await new ServicioAcceso(dbSinLlave(), api).crearSesionLocal(
      '123456',
      await api.acceso('demo', '123456'),
    );
    await vieja.table('sesion').put(registro);
    vieja.close();

    const db = new KuadraDB(nombre);
    const s = new ServicioAcceso(db, api);
    await s.desbloquear('123456');
    const todo = await volcado(db);
    for (const secreto of [origen.datos.clientes[0]!.nombre, 'REFSECRETA77', '7331']) {
      expect(todo).not.toContain(secreto);
    }
    for (const t of db.tables.filter((t) => t.name !== 'sesion')) {
      const filas = await crudas(db, t.name);
      expect(filas.every((x) => CAMPO_CIFRADO in x)).toBe(true);
    }
    expect(await db.pagos.count()).toBe(await origen.db.pagos.count());
    expect(await db.meta.count()).toBe(await origen.db.meta.count());
    await db.cifrarPendientes(); // repetir no hace nada

    await new Sincronizador({ db, api, enLinea: () => true }).sincronizar({ forzar: true });
    expect(api.recibidos.pagos).toHaveLength(1);
    const [subida] = [...api.archivos.values()].filter((x) => typeof x !== 'string') as Blob[];
    expect(subida!.type).toBe('image/jpeg');
    expect(Array.from((await leerFoto(subida!)).datos)).toEqual(Array.from(BYTES));
  });
});

describe('caché de filas descifradas', () => {
  it('mutar lo leído no la contamina y se vacía al bloquear', async () => {
    const db = dbSinLlave();
    const llave = llaveNueva();
    db.abrirCifrado(llave.slice());
    await db.guardarMeta('org', { nombre: 'A', config: { bancos: ['Nequi'] } });
    type Org = { nombre: string; config: { bancos: string[] } };
    const primera = (await db.leerMeta<Org>('org'))!;
    primera.nombre = 'otro';
    primera.config.bancos.push('x');
    const segunda = await db.leerMeta<Org>('org');
    expect(segunda).toEqual({ nombre: 'A', config: { bancos: ['Nequi'] } });

    // Con otra llave, lo que se descifró antes ya no está.
    db.cerrarCifrado();
    await expect(db.leerMeta('org')).rejects.toBeInstanceOf(ErrorBaseBloqueada);
    db.abrirCifrado(llaveNueva());
    await expect(db.leerMeta('org')).rejects.toBeInstanceOf(ErrorFilaIlegible);
  });
});

describe('dos pestañas', () => {
  it('si otra borra la sesión, esta suelta la llave y vuelve al acceso', async () => {
    const { db } = await montarConSesion();
    const otra = new KuadraDB(db.name);
    await new ServicioAcceso(otra, new ApiSimulada()).borrarTodo();
    await waitFor(() => expect(db.bloqueada).toBe(true));
    expect(
      await screen.findByRole('button', { name: 'Entrar a la demostración' }),
    ).toBeInTheDocument();
    otra.close();
  });

  it('la sesión propia sigue vigente al bloquear; una reemplazada no', async () => {
    const db = dbSinLlave();
    const a = new ServicioAcceso(db, new ApiSimulada());
    await a.iniciarSesion('demo', '123456');
    a.bloquear();
    expect(await a.sigueVigente()).toBe(true);
    const b = new ServicioAcceso(new KuadraDB(db.name), new ApiSimulada());
    await b.borrarTodo();
    await b.iniciarSesion('demo', '123456');
    expect(await a.sigueVigente()).toBe(false);
    expect(await b.sigueVigente()).toBe(true);
  });
});

describe('caché de consultas de Dexie', () => {
  it('solo recibe filas cifradas', async () => {
    const db = dbNueva();
    await db.clientes.put({ id: 'c1', ruta_id: 'r1', nombre: 'Secreto' } as never);
    let leidos: unknown[] = [];
    const sub = liveQuery(() => db.clientes.toArray()).subscribe((x) => (leidos = x));
    await waitFor(() => expect(leidos).toMatchObject([{ nombre: 'Secreto' }]));
    const guardado = Dexie.cache[`idb://${db.name}/clientes`]?.queries.query[''] ?? [];
    const filas = guardado.flatMap((q) => (q.res ?? []) as Fila[]);
    sub.unsubscribe();
    expect(filas).toHaveLength(1);
    expect(Object.keys(filas[0]!).sort()).toEqual([CAMPO_CIFRADO, 'id', 'ruta_id'].sort());
  });
});
