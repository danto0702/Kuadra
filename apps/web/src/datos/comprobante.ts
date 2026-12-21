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
}

export interface DatosComprobante {
  negocio: string;
  cliente: string;
  /** Instante del cobro (ISO). */
  fecha: string;
  zonaHoraria?: string;
  partes: ParteComprobante[];
  saldoNuevo: number;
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
      lineas.push(`Digital: ${pesosTxt(p.monto)} - Por verificar${detalle ? ` (${detalle})` : ''}`);
    }
  }
  const total = d.partes.reduce((s, p) => s + p.monto, 0);
  lineas.push(`Total recibido: ${pesosTxt(total)}`);
  lineas.push(`Nuevo saldo: ${pesosTxt(d.saldoNuevo)}`);
  lineas.push('Gracias por tu pago.');
  return lineas.join('\n');
}

export function enlaceWhatsApp(telefono: string | null | undefined, texto: string): string {
  const numero = telefonoWhatsApp(telefono);
  return `https://wa.me/${numero ?? ''}?text=${encodeURIComponent(texto)}`;
}
