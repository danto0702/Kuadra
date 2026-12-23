import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { KuadraDB } from './db';

describe('actualización de la base local a la etapa 5', () => {
  it('encola las fotos de gastos que solo estaban en el teléfono', async () => {
    const nombre = `migracion-${Math.random().toString(36).slice(2)}`;
    const vieja = new Dexie(nombre);
    vieja.version(2).stores({
      gastos: 'id, estado',
      outbox: '++seq, &clave, estado, tabla',
      fotos: 'path, estado, clave',
    });
    await vieja.table('gastos').add({ id: 'g1', org_id: 'o1', estado: 'pendiente', foto: 'x' });
    await vieja.table('outbox').add({
      clave: 'gastos:g1',
      estado: 'pendiente',
      tabla: 'gastos',
      fila: { id: 'g1', foto_recibo_path: null },
    });
    vieja.close();

    const db = new KuadraDB(nombre);
    db.abrirCifrado(new Uint8Array(32).fill(7));
    await db.cifrarPendientes();
    expect(await db.fotos.toArray()).toMatchObject([
      { path: 'o1/gastos/g1.webp', clave: 'gastos:g1', estado: 'pendiente' },
    ]);
    expect((await db.outbox.toArray())[0]!.fila.foto_recibo_path).toBe('o1/gastos/g1.webp');
    db.close();
  });
});
