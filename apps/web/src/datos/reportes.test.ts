import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { CONTRASENA_DEMO, CORREO_DEMO } from './demo';
import { ApiSimulada, ID_ORG, idRuta } from './apiSimulada';
import type { OpcionesSimulada } from './apiSimulada';
import { ErrorApi } from './api';
import { DEFINICIONES } from './columnas';
import { archivoCsv, csvDe } from './csv';
import { celda } from './excel';
import {
  CONJUNTOS,
  Cancelado,
  descargarConjuntos,
  pedirEstadoCuenta,
  pedirIndicadores,
} from './reportes';
import type { PeticionExportar } from './reportes';
import { hoyISO } from './reloj';

async function api(opciones: OpcionesSimulada = {}) {
  const a = new ApiSimulada({ clientes: 12, ...opciones });
  await a.accesoCorreo(CORREO_DEMO, CONTRASENA_DEMO);
  return a;
}

const hoy = hoyISO(Date.now());
const hace = (n: number) => hoyISO(Date.now() - n * 86_400_000);
const rango = { desde: hace(89), hasta: hoy };
const todo: PeticionExportar = {
  orgId: ID_ORG,
  conjuntos: CONJUNTOS,
  desde: null,
  hasta: null,
  rutaId: null,
};
const suma = <T>(l: T[], f: (x: T) => number) => l.reduce((s, x) => s + f(x), 0);

describe('indicadores de la demostración', () => {
  it('las rutas, la serie y el envejecimiento suman los totales', async () => {
    const d = await pedirIndicadores(await api(), ID_ORG, rango, null);
    const p = d.periodo;
    expect(p.recaudado).toBeGreaterThan(0);
    expect(p.recaudado).toBe(p.efectivo + p.digital);
    expect(d.serie).toHaveLength(90);
    expect(suma(d.serie, (x) => x.recaudado)).toBe(p.recaudado);
    expect(suma(d.serie, (x) => x.esperado)).toBe(p.esperado);
    for (const campo of ['recaudado', 'esperado', 'intereses', 'gastos', 'resultado'] as const) {
      expect(suma(d.rutas, (r) => r[campo])).toBe(p[campo]);
    }
    expect(p.resultado).toBe(p.intereses - p.gastos);
    expect(suma(d.cartera.aging, (a) => a.saldo)).toBe(d.cartera.saldo);
    expect(suma(d.rutas, (r) => r.saldo)).toBe(d.cartera.saldo);
    expect(d.cartera.par.map((x) => x.dias)).toEqual([0, 7, 15, 30]);
    expect(d.cartera.aging.map((x) => x.rango)).toEqual([
      'al_dia',
      '1_7',
      '8_15',
      '16_30',
      'mas_30',
    ]);
    expect(d.rutas.length).toBe(5);
  });

  it('coincide con lo exportado: recaudado y saldo', async () => {
    const a = await api();
    const d = await pedirIndicadores(a, ID_ORG, rango, null);
    const [cartera, pagos] = await descargarConjuntos(a, {
      ...todo,
      conjuntos: ['cartera', 'pagos'],
      ...rango,
    });
    expect(suma(cartera!.filas, (f) => Number(f.saldo))).toBe(d.cartera.saldo);
    const vigentes = pagos!.filas.filter((f) => f.estado === 'vigente');
    expect(suma(vigentes, (f) => Number(f.monto))).toBe(d.periodo.recaudado);
  });

  it('sin denominador la efectividad es null', async () => {
    const d = await pedirIndicadores(
      await api({ panelCajas: false }),
      ID_ORG,
      { desde: hace(360), hasta: hace(350) },
      null,
    );
    expect(d.periodo.efectividad_bp).toBeNull();
  });

  it('el periodo termina hoy; con inicio futuro la serie va vacía', async () => {
    const a = await api();
    const manana = hace(-1);
    const d = await pedirIndicadores(a, ID_ORG, { desde: hace(2), hasta: hace(-5) }, null);
    expect(d.hasta).toBe(hace(-5));
    expect(d.serie.map((x) => x.fecha)).toEqual([hace(2), hace(1), hoy]);
    const futuro = await pedirIndicadores(a, ID_ORG, { desde: manana, hasta: hace(-9) }, null);
    expect(futuro.serie).toEqual([]);
    expect(futuro.periodo).toMatchObject({ recaudado: 0, esperado: 0, gastos: 0, colocado: 0 });
  });

  it('las cuotas exportadas traen el estado de su crédito', async () => {
    const [cuotas] = await descargarConjuntos(await api(), { ...todo, conjuntos: ['cuotas'] });
    expect(DEFINICIONES.cuotas.columnas.at(-1)!.clave).toBe('estado_credito');
    expect(new Set(cuotas!.filas.map((f) => f.estado_credito))).toEqual(
      new Set(['activo', 'pagado']),
    );
  });

  it('respeta roles, rutas y rango', async () => {
    for (const rol of ['cobrador', 'bodeguero'] as const) {
      const a = await api({ rol });
      await expect(pedirIndicadores(a, ID_ORG, rango, null)).rejects.toMatchObject({
        codigo: '42501',
      });
      await expect(descargarConjuntos(a, todo)).rejects.toMatchObject({ codigo: '42501' });
    }
    const sup = await api({ rol: 'supervisor' });
    const d = await pedirIndicadores(sup, ID_ORG, rango, null);
    expect(d.rutas.map((r) => r.ruta_id)).toEqual([idRuta(1), idRuta(2)]);
    await expect(pedirIndicadores(sup, ID_ORG, rango, idRuta(3))).rejects.toMatchObject({
      codigo: '42501',
    });
    await expect(
      pedirIndicadores(sup, ID_ORG, { desde: hace(400), hasta: hoy }, null),
    ).rejects.toMatchObject({ codigo: '22023' });
  });

  it('estado de cuenta: créditos pagados con paz y salvo; permisos por rol', async () => {
    const admin = await api();
    const [clientes] = await descargarConjuntos(admin, { ...todo, conjuntos: ['clientes'] });
    const propio = String(clientes!.filas[0]!.cliente_id);
    const ajeno = String(clientes!.filas.at(-1)!.cliente_id);
    const e = await pedirEstadoCuenta(admin, propio);
    const pagado = e.creditos.find((c) => c.paz_y_salvo)!;
    expect(pagado.saldo).toBe(0);
    expect(pagado.pagado_en).toBeTruthy();
    expect(suma(pagado.pagos, (p) => p.monto)).toBe(pagado.total);
    const cobrador = await api({ rol: 'cobrador' });
    await expect(pedirEstadoCuenta(cobrador, propio)).resolves.toBeTruthy();
    await expect(pedirEstadoCuenta(cobrador, ajeno)).rejects.toMatchObject({ codigo: '42501' });
    await expect(pedirEstadoCuenta(await api({ rol: 'bodeguero' }), propio)).rejects.toMatchObject({
      codigo: '42501',
    });
  });
});

describe('paginación de la exportación', () => {
  it('recorre todas las páginas y audita una vez por conjunto', async () => {
    const a = await api();
    const [completo] = await descargarConjuntos(a, { ...todo, conjuntos: ['cuotas'] });
    a.rpcLlamadas.length = 0;
    a.auditoriaExportar.length = 0;
    const avances: number[] = [];
    const [porPartes] = await descargarConjuntos(
      a,
      { ...todo, conjuntos: ['cuotas'], limite: 100 },
      { alAvanzar: (p) => avances.push(p.filas) },
    );
    expect(porPartes!.filas).toEqual(completo!.filas);
    expect(a.rpcLlamadas.length).toBe(Math.ceil(completo!.filas.length / 100));
    expect(a.auditoriaExportar).toHaveLength(1);
    expect(avances.slice(0, 3)).toEqual([0, 100, 200]);
  });

  it('si falla una página no devuelve nada', async () => {
    const a = await api();
    await expect(
      descargarConjuntos(
        a,
        { ...todo, conjuntos: ['cuotas'], limite: 100 },
        { alAvanzar: (p) => p.filas === 200 && a.fallarProximas(1, 500) },
      ),
    ).rejects.toBeInstanceOf(ErrorApi);
  });

  it('se puede cancelar, incluso con una página en camino', async () => {
    const a = await api();
    a.latenciaMs = 10_000;
    const control = new AbortController();
    const promesa = descargarConjuntos(a, todo, { senal: control.signal });
    setTimeout(() => control.abort(), 20);
    await expect(promesa).rejects.toBeInstanceOf(Cancelado);
    expect(a.rpcLlamadas).toHaveLength(1);
  });
});

const leer = (blob: Blob) =>
  new Promise<ArrayBuffer>((ok) => {
    const lector = new FileReader();
    lector.onload = () => ok(lector.result as ArrayBuffer);
    lector.readAsArrayBuffer(blob);
  });

describe('archivos', () => {
  const filas = [{ cliente: '=cmd()', monto: -500, nota: 'a;b', gasto_id: 'g' }];

  it('CSV: un archivo por conjunto, varios en .zip', async () => {
    const texto = csvDe('gastos', [{ ...filas[0], ruta: '@ruta' }]);
    expect(texto.startsWith('\uFEFFGasto;Fecha;Ruta')).toBe(true);
    expect(texto).toContain("'@ruta");
    expect(texto).toContain(';-500;"a;b"');
    const uno = archivoCsv([{ conjunto: 'gastos', filas }], '2026-12-22');
    expect(uno.nombre).toBe('kuadra-gastos-2026-12-22.csv');
    const varios = archivoCsv(
      [
        { conjunto: 'gastos', filas },
        { conjunto: 'pagos', filas: [] },
      ],
      '2026-12-22',
    );
    expect(varios.nombre).toBe('kuadra-csv-2026-12-22.zip');
    const zip = unzipSync(new Uint8Array(await leer(varios.blob)));
    expect(Object.keys(zip)).toEqual(['gastos.csv', 'pagos.csv']);
    expect(strFromU8(zip['gastos.csv']!)).toContain('-500');
  });

  it('Excel: montos como número, fechas como fecha y texto como texto', () => {
    const col = (c: string) => DEFINICIONES.pagos.columnas.find((x) => x.clave === c)!;
    expect(celda(col('monto'), -500, 'America/Bogota')).toMatchObject({
      type: Number,
      value: -500,
    });
    expect(celda(col('fecha'), '2026-12-22', 'America/Bogota')).toMatchObject({
      type: Date,
      value: new Date('2026-12-22T00:00:00Z'),
    });
    expect(celda(col('cliente'), '=1+1', 'America/Bogota')).toMatchObject({
      type: String,
      value: '=1+1',
    });
    expect(celda(col('motivo'), null, 'America/Bogota')).toBeNull();
  });
});
