/** Contrato de reportes (docs/REPORTES.md): tipos, llamadas, paginación y último reporte guardado. */
import type { DiaSerie, Periodo, Rango } from '@kuadra/dominio';
import { ErrorApi } from './api';
import type { ApiKuadra } from './api';
import type { KuadraDB } from './db';

export interface FilaRutaReporte {
  ruta_id: string;
  nombre: string;
  cobrador: string | null;
  recaudado: number;
  esperado: number;
  efectividad_bp: number | null;
  intereses: number;
  gastos: number;
  resultado: number;
  saldo: number;
  saldo_mora: number;
  creditos: number;
}

export type RangoAgingReporte = 'al_dia' | '1_7' | '8_15' | '16_30' | 'mas_30';

export interface Indicadores {
  desde: string;
  hasta: string;
  hoy: string;
  periodo: {
    recaudado: number;
    efectivo: number;
    digital: number;
    por_verificar: number;
    num_pagos: number;
    esperado: number;
    efectividad_bp: number | null;
    intereses: number;
    gastos: number;
    resultado: number;
    colocado: number;
    creditos_nuevos: number;
  };
  cartera: {
    saldo: number;
    saldo_capital: number;
    creditos: number;
    clientes: number;
    par: Array<{ dias: number; capital: number; bp: number | null }>;
    aging: Array<{ rango: RangoAgingReporte; saldo: number; creditos: number }>;
  };
  serie: DiaSerie[];
  rutas: FilaRutaReporte[];
}

export const CONJUNTOS = [
  'cartera',
  'cuotas',
  'clientes',
  'pagos',
  'gastos',
  'cierres',
  'movimientos_caja',
] as const;
export type Conjunto = (typeof CONJUNTOS)[number];
export type FilaExportada = Record<string, unknown>;

export interface EstadoCuenta {
  org: { nombre: string; zona_horaria: string };
  emitido_en: string;
  cliente: {
    id: string;
    nombre: string;
    apodo: string | null;
    documento: string | null;
    telefono: string | null;
  };
  creditos: Array<{
    id: string;
    fecha_inicio: string;
    estado: string;
    capital: number;
    interes_total: number;
    total: number;
    pagado: number;
    saldo: number;
    dias_mora: number;
    paz_y_salvo: boolean;
    pagado_en: string | null;
    cuotas: Array<{
      numero: number;
      vencimiento: string;
      valor: number;
      pagado: number;
      saldo: number;
    }>;
    pagos: Array<{
      id: string;
      fecha: string;
      metodo: string;
      banco: string | null;
      referencia: string | null;
      monto: number;
      verificacion: string;
      estado: string;
    }>;
  }>;
}

/** Llamada con un reintento si el token venció. */
async function llamar(
  api: ApiKuadra,
  nombre: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  try {
    return await api.rpc(nombre, args);
  } catch (err) {
    if (!(err instanceof ErrorApi) || !err.noAutorizado) throw err;
    if (!(await api.refrescarSesion().catch(() => null))) throw err;
    return api.rpc(nombre, args);
  }
}

export function sinSenal(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function esSinRed(err: unknown): boolean {
  return err instanceof ErrorApi && err.estado === 0;
}

export function mensajeReporte(err: unknown): string {
  if (err instanceof ErrorApi) {
    if (err.estado === 0) return 'No hay señal. Inténtalo de nuevo cuando tengas conexión.';
    if (err.codigo === '42501') return 'No tienes permiso para ver esta información.';
    if (err.codigo === '22023') return 'Revisa las fechas: el rango es de 1 a 366 días.';
    if (err.noAutorizado)
      return 'Tu cuenta se desconectó. Toca «Reconectar» en el aviso de arriba.';
  }
  return 'No pudimos traer la información. Inténtalo de nuevo en un momento.';
}

export async function pedirIndicadores(
  api: ApiKuadra,
  orgId: string,
  rango: Rango,
  rutaId: string | null,
): Promise<Indicadores> {
  if (sinSenal()) throw new ErrorApi(0, 'Sin conexión');
  return (await llamar(api, 'reporte_indicadores', {
    p_org_id: orgId,
    p_desde: rango.desde,
    p_hasta: rango.hasta,
    p_ruta_id: rutaId,
  })) as Indicadores;
}

export async function pedirEstadoCuenta(api: ApiKuadra, clienteId: string): Promise<EstadoCuenta> {
  if (sinSenal()) throw new ErrorApi(0, 'Sin conexión');
  return (await llamar(api, 'estado_cuenta', { p_cliente_id: clienteId })) as EstadoCuenta;
}

// ------------------------------------------------------------------ exportar
export class Cancelado extends Error {
  constructor() {
    super('Exportación cancelada');
    this.name = 'Cancelado';
  }
}

/** Espera la promesa o se rinde apenas se cancela. */
function oCancelar<T>(promesa: Promise<T>, senal: AbortSignal | undefined): Promise<T> {
  if (!senal) return promesa;
  return new Promise<T>((resolver, rechazar) => {
    const alCancelar = () => rechazar(new Cancelado());
    if (senal.aborted) alCancelar();
    else senal.addEventListener('abort', alCancelar, { once: true });
    promesa.then(resolver, rechazar).finally(() => senal.removeEventListener('abort', alCancelar));
  });
}

export interface PeticionExportar {
  orgId: string;
  conjuntos: readonly Conjunto[];
  desde: string | null;
  hasta: string | null;
  rutaId: string | null;
  limite?: number;
}

export interface Progreso {
  conjunto: Conjunto;
  indice: number;
  total: number;
  filas: number;
}

/**
 * Pagina `exportar_datos` hasta `siguiente = null`. Si una página falla o se cancela, lanza y no
 * devuelve nada: nunca se arma un archivo incompleto.
 */
export async function descargarConjuntos(
  api: ApiKuadra,
  p: PeticionExportar,
  opciones: { senal?: AbortSignal; alAvanzar?(a: Progreso): void } = {},
): Promise<Array<{ conjunto: Conjunto; filas: FilaExportada[] }>> {
  const salida: Array<{ conjunto: Conjunto; filas: FilaExportada[] }> = [];
  for (const [i, conjunto] of p.conjuntos.entries()) {
    const filas: FilaExportada[] = [];
    let cursor: unknown = null;
    const vistos = new Set<string>();
    do {
      if (opciones.senal?.aborted) throw new Cancelado();
      opciones.alAvanzar?.({
        conjunto,
        indice: i + 1,
        total: p.conjuntos.length,
        filas: filas.length,
      });
      const pagina = (await oCancelar(
        llamar(api, 'exportar_datos', {
          p: {
            org_id: p.orgId,
            conjunto,
            desde: p.desde,
            hasta: p.hasta,
            ruta_id: p.rutaId,
            cursor,
            limite: p.limite ?? 1000,
          },
        }),
        opciones.senal,
      )) as { filas?: FilaExportada[]; siguiente?: unknown };
      if (!Array.isArray(pagina?.filas)) throw new ErrorApi(500, 'Respuesta incompleta');
      for (const f of pagina.filas) filas.push(f);
      cursor = pagina.siguiente ?? null;
      if (cursor !== null) {
        const marca = JSON.stringify(cursor);
        if (vistos.has(marca)) throw new ErrorApi(500, 'La paginación no avanza');
        vistos.add(marca);
      }
    } while (cursor !== null);
    salida.push({ conjunto, filas });
  }
  return salida;
}

// ------------------------------------------------------------ último reporte
export interface ReporteGuardado {
  guardado_en: number;
  periodo: Periodo;
  ruta_id: string | null;
  ruta_nombre: string | null;
  /** Rutas visibles (del último reporte sin filtro), para el selector. */
  rutas: Array<{ id: string; nombre: string }>;
  datos: Indicadores;
}

/** Separado por organización y persona; `borrarTodo` lo elimina con lo demás. */
export function claveReporte(orgId: string, perfilId: string): string {
  return `reporte:${orgId}:${perfilId}`;
}

export function leerReporte(db: KuadraDB, orgId: string, perfilId: string) {
  return db.leerMeta<ReporteGuardado>(claveReporte(orgId, perfilId));
}

export async function guardarReporte(
  db: KuadraDB,
  orgId: string,
  perfilId: string,
  reporte: ReporteGuardado,
): Promise<void> {
  // Si ya se borraron los datos locales, no se vuelve a escribir nada.
  await db.transaction('rw', db.meta, db.sesion, async () => {
    if ((await db.sesion.count()) === 0) return;
    await db.guardarMeta(claveReporte(orgId, perfilId), reporte);
  });
}
