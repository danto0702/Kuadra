import Dexie from 'dexie';
import type { Table } from 'dexie';
import type {
  ClienteLocal,
  DecisionPendiente,
  FotoPendiente,
  Credito,
  Cuota,
  GastoLocal,
  ItemOutbox,
  Meta,
  MovimientoLocal,
  NovedadLocal,
  PagoLocal,
  Plantilla,
} from './tipos';

/** Registro de la sesión cifrada (ver src/seguridad/cripto.ts). */
export interface RegistroSesion {
  id: 'actual';
  [campo: string]: unknown;
}

export class KuadraDB extends Dexie {
  clientes!: Table<ClienteLocal, string>;
  creditos!: Table<Credito, string>;
  cuotas!: Table<Cuota, string>;
  plantillas!: Table<Plantilla, string>;
  sesion!: Table<RegistroSesion, string>;
  pagos!: Table<PagoLocal, string>;
  gastos!: Table<GastoLocal, string>;
  novedades!: Table<NovedadLocal, string>;
  outbox!: Table<ItemOutbox, number>;
  meta!: Table<Meta, string>;
  fotos!: Table<FotoPendiente, string>;
  decisiones!: Table<DecisionPendiente, string>;
  movimientos!: Table<MovimientoLocal, string>;

  constructor(nombre: string) {
    super(nombre);
    this.version(1).stores({
      clientes: 'id, ruta_id, nombre_n, apodo_n, documento_n',
      creditos: 'id, cliente_id',
      cuotas: 'id, credito_id, vencimiento',
      plantillas: 'id',
      sesion: 'id',
      pagos: 'id, grupo_pago_id, cliente_id, credito_id, estado',
      gastos: 'id, estado',
      novedades: 'id, cliente_id, estado',
      // ++seq conserva el orden de creación; &clave impide encolar dos veces lo mismo.
      outbox: '++seq, &clave, estado, tabla',
      meta: 'clave',
    });
    this.version(2).stores({
      fotos: 'path, estado, clave',
      decisiones: 'pago_id, orden',
    });
    // Etapa 5: entregas parciales, y las fotos de gastos guardadas antes de que existiera la cola
    // de fotos (etapa 4) entran ahora a la cola de subida.
    this.version(3)
      .stores({ movimientos: 'id, estado' })
      .upgrade(async (tx) => {
        const gastos = await tx.table('gastos').toArray();
        for (const g of gastos) {
          if (!g.foto || g.foto_recibo_path || g.estado === 'rechazado') continue;
          const path = `${g.org_id}/gastos/${g.id}.webp`;
          await tx.table('fotos').put({
            path,
            clave: `gastos:${g.id}`,
            blob: g.foto,
            estado: 'pendiente',
            intentos: 0,
            proximo_intento: 0,
          });
          await tx.table('gastos').update(g.id, { foto_recibo_path: path });
          // Si aún no se ha enviado, la fila sube ya con la ruta de la foto.
          await tx
            .table('outbox')
            .where('clave')
            .equals(`gastos:${g.id}`)
            .modify((i) => {
              i.fila.foto_recibo_path = path;
            });
        }
      });
  }

  async leerMeta<T>(clave: string): Promise<T | undefined> {
    const fila = await this.meta.get(clave);
    return fila?.valor as T | undefined;
  }

  async guardarMeta(clave: string, valor: unknown): Promise<void> {
    await this.meta.put({ clave, valor });
  }

  /** Borra TODO el contenido local (datos, sesión cifrada y metadatos). */
  async borrarTodo(): Promise<void> {
    await this.transaction('rw', this.tables, async () => {
      await Promise.all(this.tables.map((t) => t.clear()));
    });
  }
}

let instancia: KuadraDB | null = null;
let nombreActual = '';

export const NOMBRE_DB = 'kuadra';
export const NOMBRE_DB_DEMO = 'kuadra-demo';

/** Base local compartida de la app. En pruebas se pasa un nombre propio. */
export function obtenerDb(nombre: string = NOMBRE_DB): KuadraDB {
  if (!instancia || nombreActual !== nombre) {
    instancia?.close();
    instancia = new KuadraDB(nombre);
    nombreActual = nombre;
  }
  return instancia;
}

/** Identificador estable de este teléfono/navegador para `dispositivo_id`. */
export async function dispositivoId(db: KuadraDB, nuevo: () => string): Promise<string> {
  const actual = await db.leerMeta<string>('dispositivo_id');
  if (actual) return actual;
  const id = nuevo();
  await db.guardarMeta('dispositivo_id', id);
  return id;
}
