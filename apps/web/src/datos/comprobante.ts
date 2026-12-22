import { pesosTxt } from './formato';

/** Número de WhatsApp en formato internacional sin "+": 10 dígitos de Colombia llevan prefijo 57. */
export function telefonoWhatsApp(telefono: string | null | undefined): string | null {
  const d = (telefono ?? '').replace(/\D/g, '');
  if (d.length === 10) return `57${d}`;
  if (d.length >= 11 && d.length <= 15) return d;
  return null;
}

export interface ParteComprobante {
  metodo: 'efectivo' | 'digital';
  monto: number;
  banco?: string | null;
  referencia?: string | null;
  /** Solo para digitales; si no se dice, se asume que falta verificar. */
  porVerificar?: boolean;
}

export interface DatosComprobante {
  negocio: string;
  cliente: string;
  /** Instante del cobro (ISO). */
  fecha: string;
  zonaHoraria?: string;
  partes: ParteComprobante[];
  /** Solo si el cobro se repartió entre varios créditos. */
  reparto?: { etiqueta: string; monto: number }[];
  saldoNuevo: number;
  /** Número corto del comprobante. */
  numero?: string;
  /** Rótulo del saldo (p. ej. "Saldo a la fecha de emisión"). */
  saldoEtiqueta?: string;
}

export function fechaHoraLegible(iso: string, zona = 'America/Bogota'): string {
  try {
    return new Intl.DateTimeFormat('es-CO', {
      timeZone: zona,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** Texto del comprobante para enviar al cliente. El saldo es provisional hasta que se sincronice. */
export function textoComprobante(d: DatosComprobante): string {
  const lineas = [
    `Comprobante de pago - ${d.negocio}`,
    ...(d.numero ? [`N.º ${d.numero}`] : []),
    `Cliente: ${d.cliente}`,
    `Fecha: ${fechaHoraLegible(d.fecha, d.zonaHoraria)}`,
  ];
  for (const p of d.partes) {
    if (p.metodo === 'efectivo') {
      lineas.push(`Efectivo: ${pesosTxt(p.monto)}`);
    } else {
      const detalle = [p.banco, p.referencia ? `ref. ${p.referencia}` : null]
        .filter(Boolean)
        .join(', ');
      const estado = p.porVerificar === false ? '' : ' - Por verificar';
      lineas.push(`Digital: ${pesosTxt(p.monto)}${estado}${detalle ? ` (${detalle})` : ''}`);
    }
  }
  const total = d.partes.reduce((s, p) => s + p.monto, 0);
  lineas.push(`Total recibido: ${pesosTxt(total)}`);
  for (const r of d.reparto ?? []) lineas.push(`Abono al ${r.etiqueta}: ${pesosTxt(r.monto)}`);
  lineas.push(`${d.saldoEtiqueta ?? 'Nuevo saldo'}: ${pesosTxt(d.saldoNuevo)}`);
  lineas.push('Este comprobante no es una factura electrónica.');
  lineas.push('Gracias por tu pago.');
  return lineas.join('\n');
}

export function enlaceWhatsApp(telefono: string | null | undefined, texto: string): string {
  const numero = telefonoWhatsApp(telefono);
  return `https://wa.me/${numero ?? ''}?text=${encodeURIComponent(texto)}`;
}

/** Junta las partes del mismo método y referencia (un cobro repartido tiene una por crédito). */
export function unirPartes(partes: readonly ParteComprobante[]): ParteComprobante[] {
  const por = new Map<string, ParteComprobante>();
  for (const p of partes) {
    const clave = JSON.stringify([p.metodo, p.banco, p.referencia, p.porVerificar]);
    const previa = por.get(clave);
    if (previa) previa.monto += p.monto;
    else por.set(clave, { ...p });
  }
  return [...por.values()];
}
