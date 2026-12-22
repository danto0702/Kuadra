/** Datos de un comprobante a partir de lo guardado en el teléfono (funciona sin señal). */
import { unirPartes } from './comprobante';
import type { DatosComprobante, ParteComprobante } from './comprobante';
import { etiquetasCreditos } from './ruta';
import type { KuadraDB } from './db';
import { conComprobante, cuotasConPendientes, pagoVigente, saldoDe } from './saldo';
import type { ContextoActivo, Organizacion, PagoLocal } from './tipos';

export interface DatosReciboPdf extends DatosComprobante {
  numero: string;
  documento: string | null;
  saldo: number;
  saldoEtiqueta: string;
  provisional: boolean;
}

/** Número corto del comprobante: el final (aleatorio) del identificador del cobro. */
export function numeroComprobante(grupoId: string): string {
  return grupoId.replaceAll('-', '').slice(-8).toUpperCase();
}

export interface Recibo {
  pdf: DatosReciboPdf;
  telefono: string | null;
  nombreArchivo: string;
}

/**
 * Un cobro (un grupo; un mixto trae dos partes) = un comprobante. Los pagos anulados o rechazados
 * no cuentan; si no queda ninguno vigente, no hay comprobante (null).
 */
export async function cargarRecibo(db: KuadraDB, grupoId: string): Promise<Recibo | null> {
  const partes = (await db.pagos.where('grupo_pago_id').equals(grupoId).toArray()).filter(
    conComprobante,
  );
  const primero = partes[0];
  if (!primero) return null;
  const [cliente, org, contexto, delCliente, creditos] = await Promise.all([
    db.clientes.get(primero.cliente_id),
    db.leerMeta<Organizacion>('org'),
    db.leerMeta<ContextoActivo>('contexto'),
    db.pagos.where('cliente_id').equals(primero.cliente_id).toArray(),
    db.creditos.where('cliente_id').equals(primero.cliente_id).toArray(),
  ]);
  const ids = [...new Set([...creditos.map((c) => c.id), ...partes.map((p) => p.credito_id)])];
  const cuotas = await db.cuotas.where('credito_id').anyOf(ids).toArray();
  // El saldo es lo que debe el cliente en todos sus créditos.
  const saldo = [...cuotasConPendientes(cuotas, delCliente).values()].reduce(
    (s, l) => s + saldoDe(l),
    0,
  );
  const etiquetas = etiquetasCreditos(creditos);
  const porCredito = new Map<string, number>();
  for (const p of partes)
    porCredito.set(p.credito_id, (porCredito.get(p.credito_id) ?? 0) + p.monto);
  const reparto =
    porCredito.size > 1
      ? [...porCredito].map(([id, monto]) => ({ etiqueta: etiquetas.get(id) ?? 'crédito', monto }))
      : undefined;
  // Solo si es el último abono conocido del crédito, el saldo actual es el de justo después.
  const hayPosterior = delCliente.some(
    (p) => p.grupo_pago_id !== grupoId && pagoVigente(p) && p.creado_ms > primero.creado_ms,
  );
  const saldoEtiqueta = hayPosterior
    ? 'Saldo a la fecha de emisión'
    : reparto
      ? 'Saldo total'
      : 'Nuevo saldo';
  const nombre = cliente?.apodo || cliente?.nombre || 'Cliente';
  const numero = numeroComprobante(grupoId);
  return {
    telefono: cliente?.telefono ?? null,
    nombreArchivo: `comprobante-${numero}.pdf`,
    pdf: {
      numero,
      negocio: contexto?.org_nombre ?? org?.nombre ?? 'Tu negocio',
      cliente: nombre,
      documento: cliente?.documento ?? null,
      fecha: primero.client_created_at || new Date(primero.creado_ms).toISOString(),
      zonaHoraria: org?.zona_horaria,
      partes: unirPartes(partes.sort(ordenPartes).map(parteDe)),
      reparto,
      saldo,
      saldoNuevo: saldo,
      saldoEtiqueta,
      provisional: partes.some((p) => p.estado !== 'subido'),
    },
  };
}

const ordenPartes = (a: PagoLocal, b: PagoLocal) =>
  (a.metodo === 'efectivo' ? 0 : 1) - (b.metodo === 'efectivo' ? 0 : 1);

function parteDe(p: PagoLocal): ParteComprobante {
  return {
    metodo: p.metodo,
    monto: p.monto,
    banco: p.banco,
    referencia: p.referencia,
    porVerificar: p.estado_verificacion === 'por_verificar',
  };
}
