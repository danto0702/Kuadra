/**
 * PDF generados en el dispositivo (comprobante, paz y salvo, estado de cuenta y resumen).
 * Se carga aparte; va en el precache porque el comprobante debe salir sin señal.
 */
import { porcentajeBp } from '@kuadra/dominio';
import { jsPDF } from 'jspdf';
import { fechaHoraLegible } from './comprobante';
import type { DatosReciboPdf } from './recibo';
import { pesosTxt } from './formato';
import type { EstadoCuenta, Indicadores } from './reportes';
import { ETIQUETA_AGING } from './textos';

/**
 * Las fuentes base de PDF usan WinAnsi: cubren tildes y ñ. Lo que no cabe (espacios finos,
 * emoji u otros alfabetos) se reemplaza para que no salga basura.
 */
export function limpiar(texto: string): string {
  return (
    texto
      .normalize('NFC')
      .replace(/[\u2000-\u200b]/g, ' ')
      // Espacios que no parten línea: la hora y el signo pesos se quedan con su número.
      .replace(/\u202f/g, '\u00a0')
      .replace(/\$ /g, '$\u00a0')
      .replace(/\u2212/g, '-')
      .replace(/[^\x20-\x7e\xa0-\xff\n–—‘’“”•…€]/gu, (c) => {
        const base = c.normalize('NFD').replace(/\p{M}/gu, '');
        return /^[\x20-\x7e]+$/.test(base) ? base : '?';
      })
  );
}

const INK: [number, number, number] = [31, 31, 31];
const MUTED: [number, number, number] = [90, 87, 84];
const LINEA: [number, number, number] = [200, 196, 184];

interface Estilo {
  tam?: number;
  negrita?: boolean;
  tenue?: boolean;
  centrado?: boolean;
  despues?: number;
}

/** Cursor vertical sobre el documento, con salto de página y ajuste de líneas. */
class Hoja {
  y: number;
  constructor(
    readonly doc: jsPDF,
    readonly margen: number,
  ) {
    this.y = margen;
  }

  get ancho(): number {
    return this.doc.internal.pageSize.getWidth() - this.margen * 2;
  }

  private preparar(e: Estilo) {
    this.doc.setFont('helvetica', e.negrita ? 'bold' : 'normal');
    this.doc.setFontSize(e.tam ?? 10);
    this.doc.setTextColor(...(e.tenue ? MUTED : INK));
  }

  private alto(tam: number): number {
    return tam * 0.3528 * 1.3;
  }

  asegurar(alto: number) {
    if (this.y + alto > this.doc.internal.pageSize.getHeight() - this.margen) {
      this.doc.addPage();
      this.y = this.margen;
    }
  }

  texto(texto: string, e: Estilo = {}) {
    this.preparar(e);
    const lineas = this.doc.splitTextToSize(limpiar(texto), this.ancho) as string[];
    const alto = this.alto(e.tam ?? 10);
    for (const linea of lineas) {
      this.asegurar(alto);
      this.doc.text(linea, e.centrado ? this.margen + this.ancho / 2 : this.margen, this.y, {
        align: e.centrado ? 'center' : 'left',
        baseline: 'top',
      });
      this.y += alto;
    }
    this.y += e.despues ?? 0;
  }

  /** Columnas con ajuste de línea; `derecha` alinea los montos. */
  fila(celdas: string[], anchos: number[], e: Estilo & { derecha?: number[] } = {}) {
    this.preparar(e);
    const total = anchos.reduce((s, a) => s + a, 0);
    const partes = celdas.map(
      (c, i) =>
        this.doc.splitTextToSize(limpiar(c), (this.ancho * anchos[i]!) / total - 2) as string[],
    );
    const alto = this.alto(e.tam ?? 10);
    const altoFila = Math.max(...partes.map((p) => p.length)) * alto + 1.2;
    this.asegurar(altoFila);
    let x = this.margen;
    partes.forEach((p, i) => {
      const w = (this.ancho * anchos[i]!) / total;
      const der = e.derecha?.includes(i);
      p.forEach((l, k) =>
        this.doc.text(l, der ? x + w : x, this.y + k * alto, {
          align: der ? 'right' : 'left',
          baseline: 'top',
        }),
      );
      x += w;
    });
    this.y += altoFila;
  }

  linea(despues = 2) {
    this.asegurar(despues + 1);
    this.doc.setDrawColor(...LINEA);
    this.doc.line(this.margen, this.y, this.margen + this.ancho, this.y);
    this.y += despues;
  }
}

const blobDe = (doc: jsPDF): Blob => doc.output('blob');

function fechaLarga(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!a || !m || !d) return iso;
  return new Intl.DateTimeFormat('es-CO', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(a, m - 1, d)));
}

const fechaNum = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

// ---------------------------------------------------------------- comprobante
const ANCHO_RECIBO = 80;

function dibujarRecibo(h: Hoja, d: DatosReciboPdf) {
  h.texto(d.negocio, { tam: 14, negrita: true, centrado: true, despues: 1 });
  h.texto('Comprobante de pago', { tam: 11, centrado: true });
  h.texto(`N.º ${d.numero}`, { tam: 11, negrita: true, centrado: true, despues: 2 });
  h.linea(3);
  h.texto('Cliente', { tam: 9, tenue: true });
  h.texto(d.cliente, { tam: 12, negrita: true, despues: 1 });
  if (d.documento) h.texto(`Documento ${d.documento}`, { tam: 10 });
  h.texto(fechaHoraLegible(d.fecha, d.zonaHoraria), { tam: 10, despues: 2 });
  h.linea(3);
  for (const p of d.partes) {
    const metodo = p.metodo === 'efectivo' ? 'Efectivo' : 'Digital';
    h.fila([metodo, pesosTxt(p.monto)], [1, 1], { tam: 11, derecha: [1] });
    const detalle = [p.banco, p.referencia ? `ref. ${p.referencia}` : null]
      .filter(Boolean)
      .join(', ');
    if (detalle) h.texto(detalle, { tam: 9, tenue: true });
    if (p.porVerificar) h.texto('Por verificar', { tam: 10, negrita: true });
    h.y += 1;
  }
  const total = d.partes.reduce((s, p) => s + p.monto, 0);
  h.linea(3);
  h.fila(['Total recibido', pesosTxt(total)], [1, 1], { tam: 14, negrita: true, derecha: [1] });
  for (const r of d.reparto ?? []) {
    h.fila([`Abono al ${r.etiqueta}`, pesosTxt(r.monto)], [2, 1], { tam: 10, derecha: [1] });
  }
  h.y += 2;
  h.texto(d.saldoEtiqueta, { tam: 10, tenue: true });
  h.texto(pesosTxt(d.saldo), { tam: 13, negrita: true });
  if (d.provisional) {
    h.texto('Saldo provisional: este cobro aún no se ha enviado.', { tam: 9, tenue: true });
  }
  h.y += 3;
  h.linea(3);
  h.texto('Este comprobante no es una factura electrónica.', {
    tam: 9,
    tenue: true,
    centrado: true,
  });
}

/** Recibo de 80 mm de ancho; el alto se ajusta al contenido. */
export function pdfRecibo(d: DatosReciboPdf): Blob {
  const nuevo = (alto: number) =>
    new jsPDF({ unit: 'mm', format: [ANCHO_RECIBO, alto], compress: true });
  // Primera pasada para medir, segunda con el alto exacto.
  const prueba = new Hoja(nuevo(1000), 6);
  dibujarRecibo(prueba, d);
  const doc = nuevo(Math.max(ANCHO_RECIBO + 1, Math.ceil(prueba.y + 6)));
  dibujarRecibo(new Hoja(doc, 6), d);
  return blobDe(doc);
}

// ---------------------------------------------------------------- paz y salvo
export function textoPazYSalvo(e: EstadoCuenta, credito: EstadoCuenta['creditos'][number]): string {
  const doc = e.cliente.documento ? ` (documento ${e.cliente.documento})` : '';
  const ultimo = credito.pagado_en
    ? `, con fecha del último pago el ${fechaLarga(credito.pagado_en)}`
    : '';
  return (
    `${e.org.nombre} hace constar que ${e.cliente.nombre}${doc} pagó en su totalidad el crédito ` +
    `iniciado el ${fechaLarga(credito.fecha_inicio)}, por valor de ${pesosTxt(credito.total)}${ultimo}.`
  );
}

export function pdfPazYSalvo(e: EstadoCuenta, credito: EstadoCuenta['creditos'][number]): Blob {
  const doc = new jsPDF({ unit: 'mm', format: 'a5', compress: true });
  const h = new Hoja(doc, 16);
  h.texto(e.org.nombre, { tam: 16, negrita: true, centrado: true, despues: 8 });
  h.texto('Paz y salvo', { tam: 20, negrita: true, centrado: true, despues: 10 });
  h.texto(textoPazYSalvo(e, credito), { tam: 12, despues: 12 });
  h.texto(`Emitido el ${fechaHoraLegible(e.emitido_en, e.org.zona_horaria)}`, {
    tam: 10,
    tenue: true,
  });
  return blobDe(doc);
}

// ------------------------------------------------------------ estado de cuenta
type PagoCuenta = EstadoCuenta['creditos'][number]['pagos'][number];

const METODOS: Record<string, string> = {
  efectivo: 'Efectivo',
  digital: 'Digital',
  compensacion: 'Renovación',
};

export function medioPago(p: PagoCuenta): string {
  return [METODOS[p.metodo] ?? p.metodo, p.banco, p.referencia ? `ref. ${p.referencia}` : null]
    .filter(Boolean)
    .join(', ');
}

export function estadoPago(p: PagoCuenta): string {
  if (p.estado === 'anulado') return 'Anulado';
  if (p.estado === 'rechazado') return 'Rechazado';
  return p.verificacion === 'por_verificar' ? 'Por verificar' : 'Vigente';
}
export function pdfEstadoCuenta(e: EstadoCuenta): Blob {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const h = new Hoja(doc, 14);
  h.texto(e.org.nombre, { tam: 16, negrita: true });
  h.texto('Estado de cuenta', { tam: 13, despues: 3 });
  h.texto(e.cliente.nombre, { tam: 12, negrita: true });
  if (e.cliente.apodo) h.texto(e.cliente.apodo);
  if (e.cliente.documento) h.texto(`Documento ${e.cliente.documento}`);
  h.texto(`Emitido el ${fechaHoraLegible(e.emitido_en, e.org.zona_horaria)}`, {
    tenue: true,
    despues: 3,
  });
  if (e.creditos.length === 0) h.texto('Este cliente no tiene créditos registrados.');
  for (const c of e.creditos) {
    h.asegurar(40);
    h.linea(3);
    h.texto(`Crédito iniciado el ${fechaNum(c.fecha_inicio)} (${c.estado})`, {
      tam: 12,
      negrita: true,
      despues: 1,
    });
    h.texto(
      `Capital ${pesosTxt(c.capital)} · Interés ${pesosTxt(c.interes_total)} · Total ${pesosTxt(c.total)}`,
    );
    h.texto(
      `Pagado ${pesosTxt(c.pagado)} · Saldo ${pesosTxt(c.saldo)} · Días de mora ${c.dias_mora}`,
      { despues: 3 },
    );
    const anchos = [1, 2, 2, 2, 2];
    const derecha = [2, 3, 4];
    h.fila(['Cuota', 'Vence', 'Valor', 'Pagado', 'Saldo'], anchos, { negrita: true, derecha });
    for (const q of c.cuotas) {
      h.fila(
        [
          String(q.numero),
          fechaNum(q.vencimiento),
          pesosTxt(q.valor),
          pesosTxt(q.pagado),
          pesosTxt(q.saldo),
        ],
        anchos,
        { tam: 9, derecha },
      );
    }
    h.y += 3;
    if (c.pagos.length === 0) {
      h.texto('Sin pagos registrados.', { tenue: true, despues: 2 });
      continue;
    }
    const ap = [2, 4, 2, 2];
    h.fila(['Fecha', 'Medio', 'Estado', 'Monto'], ap, { negrita: true, derecha: [3] });
    for (const p of c.pagos) {
      h.fila([fechaNum(p.fecha), medioPago(p), estadoPago(p), pesosTxt(p.monto)], ap, {
        tam: 9,
        derecha: [3],
      });
    }
    h.y += 2;
  }
  return blobDe(doc);
}

// ----------------------------------------------------------------- resumen
export function pdfResumen(
  d: Indicadores,
  opciones: { negocio: string; ruta: string; emitido: string },
): Blob {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const h = new Hoja(doc, 14);
  const p = d.periodo;
  const c = d.cartera;
  h.texto(opciones.negocio, { tam: 16, negrita: true });
  h.texto('Resumen de indicadores y cartera', { tam: 13 });
  h.texto(`Periodo ${fechaNum(d.desde)} a ${fechaNum(d.hasta)} · ${opciones.ruta}`);
  h.texto(`Generado el ${opciones.emitido}`, { tenue: true, despues: 4 });
  const par = (titulo: string, valor: string) => h.fila([titulo, valor], [3, 2], { derecha: [1] });
  h.linea(3);
  h.texto('Periodo', { tam: 12, negrita: true, despues: 2 });
  par('Recaudado', pesosTxt(p.recaudado));
  par('Efectivo', pesosTxt(p.efectivo));
  par('Digital', pesosTxt(p.digital));
  par('Digital por verificar', pesosTxt(p.por_verificar));
  par('Esperado', pesosTxt(p.esperado));
  par('Efectividad', porcentajeBp(p.efectividad_bp));
  par('Intereses recaudados', pesosTxt(p.intereses));
  par('Gastos aprobados', pesosTxt(p.gastos));
  par('Resultado estimado', pesosTxt(p.resultado));
  par('Colocado', pesosTxt(p.colocado));
  h.texto(
    'El resultado estimado no incluye comisiones bancarias, salarios ni provisión de cartera.',
    { tam: 9, tenue: true, despues: 3 },
  );
  h.linea(3);
  h.texto('Cartera a la fecha de hoy (no depende del periodo)', {
    tam: 12,
    negrita: true,
    despues: 2,
  });
  par('Saldo por cobrar', pesosTxt(c.saldo));
  par('Parte de capital', pesosTxt(c.saldo_capital));
  par('Créditos activos', String(c.creditos));
  par('Clientes con crédito', String(c.clientes));
  for (const x of c.par) {
    par(
      x.dias === 0
        ? 'Cartera en riesgo, con algún atraso'
        : `Cartera en riesgo, atraso de más de ${x.dias} días`,
      porcentajeBp(x.bp),
    );
  }
  h.y += 2;
  h.texto('Cartera por antigüedad del atraso', { negrita: true, despues: 1 });
  for (const a of c.aging) {
    par(`${ETIQUETA_AGING[a.rango]} (${a.creditos} créditos)`, pesosTxt(a.saldo));
  }
  h.y += 3;
  h.linea(3);
  h.texto('Por ruta', { tam: 12, negrita: true, despues: 2 });
  const anchos = [4, 3, 2, 3, 3];
  const derecha = [1, 2, 3, 4];
  h.fila(['Ruta', 'Recaudado', 'Efectividad', 'Saldo', 'En mora'], anchos, {
    negrita: true,
    derecha,
  });
  for (const r of d.rutas) {
    h.fila(
      [
        r.nombre,
        pesosTxt(r.recaudado),
        porcentajeBp(r.efectividad_bp),
        pesosTxt(r.saldo),
        pesosTxt(r.saldo_mora),
      ],
      anchos,
      { tam: 9, derecha },
    );
  }
  return blobDe(doc);
}
