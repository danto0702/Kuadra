/** Datos FICTICIOS de la bandeja de verificación para la demostración y las pruebas. */
import { pesosTxt } from './formato';
import type { Cliente, Credito, Cuota, ElementoBandeja } from './tipos';

export interface PagoServidor extends Record<string, unknown> {
  id: string;
  credito_id: string;
  monto: number;
  banco?: string | null;
  referencia?: string | null;
  anulado_en?: string | null;
  estado_verificacion?: string;
}

export const ID_SESION_ANTERIOR = '0000a003-0000-4000-8000-000000000002';
export const ID_SESION_CERRADA = '0000a003-0000-4000-8000-000000000090';

const BANCOS = ['Nequi', 'Daviplata', 'Bancolombia', 'Bre-B'];
const id = (tipo: string, n: number) => `${tipo}-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Imagen de un comprobante inventado, marcada "DEMO" para que nadie la confunda con una real. */
function comprobanteFicticio(banco: string, monto: number, referencia: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="560" viewBox="0 0 360 560">` +
    `<rect width="360" height="560" fill="#ffffff" stroke="#1f1f1f" stroke-width="4"/>` +
    `<g font-family="sans-serif" fill="#1f1f1f" text-anchor="middle">` +
    `<text x="180" y="60" font-size="24">Comprobante ficticio</text>` +
    `<text x="180" y="130" font-size="28">${banco}</text>` +
    `<text x="180" y="220" font-size="44" font-weight="bold">${pesosTxt(monto)}</text>` +
    `<text x="180" y="300" font-size="20">Referencia</text>` +
    `<text x="180" y="335" font-size="26">${referencia}</text>` +
    `<text x="180" y="470" font-size="96" fill="#b3261e" opacity="0.35" transform="rotate(-20 180 440)">DEMO</text>` +
    `</g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** n pagos digitales por verificar, de la jornada anterior (no alteran la caja de hoy). */
export function sembrarBandeja(
  n: number,
  ahora: number,
  clientes: Cliente[],
  creditos: readonly Credito[],
  archivos: Map<string, Blob | string>,
): PagoServidor[] {
  const salida: PagoServidor[] = [];
  for (let i = 0; i < n; i += 1) {
    const credito = creditos[i % creditos.length];
    if (!credito) break;
    const pagoId = id('0000f100', i + 1);
    const banco = BANCOS[i % BANCOS.length] as string;
    const monto = i % 7 === 3 ? 7000 : i % 11 === 5 ? 3000 : 5000;
    const referencia = i === 9 ? '0DUP100' : `M${48_200_000 + i * 7919}`;
    const cuando = new Date(ahora - (n - i + 5) * 9 * 60_000).toISOString();
    const lejos = i % 13 === 2;
    const cliente = clientes.find((c) => c.id === credito.cliente_id);
    if (lejos && cliente && cliente.lat === null) {
      cliente.lat = 4.6;
      cliente.lng = -74.08;
    }
    const path = `${credito.org_id}/pagos/${pagoId}.webp`;
    // Uno de cada seis llega sin foto.
    if (i % 6 !== 4) archivos.set(path, comprobanteFicticio(banco, monto, referencia));
    salida.push({
      id: pagoId,
      org_id: credito.org_id,
      credito_id: credito.id,
      cliente_id: credito.cliente_id,
      ruta_id: credito.ruta_id,
      metodo: 'digital',
      cuenta_destino: i % 8 === 1 ? 'cobrador' : 'negocio',
      monto,
      banco,
      referencia,
      estado_verificacion: 'por_verificar',
      grupo_pago_id: id('0000f200', i + 1),
      sesion_caja_id: ID_SESION_ANTERIOR,
      origen: 'campo',
      client_created_at: cuando,
      synced_at: cuando,
      // A unos 2 km del cliente.
      lat: lejos ? (cliente?.lat ?? 4.6) + 0.02 : null,
      lng: lejos ? (cliente?.lng ?? -74.08) : null,
    });
  }
  return salida;
}

const digitos = (r: unknown) =>
  String(r ?? '')
    .replace(/\D/g, '')
    .replace(/^0+/, '');

/** Imita `kuadra.bandeja_verificacion`. */
export function bandejaDemo(
  args: Record<string, unknown>,
  pagos: readonly PagoServidor[],
  clientes: readonly Cliente[],
  cuotas: readonly Cuota[],
  archivos: ReadonlyMap<string, Blob | string>,
  cajaCerrada: (sesionId: unknown) => boolean = () => false,
): ElementoBandeja[] {
  const pendientes = pagos
    .filter((p) => p.estado_verificacion === 'por_verificar' && !p.anulado_en)
    .sort((a, b) => String(a.synced_at).localeCompare(String(b.synced_at)));
  const despues = (args.p_despues as string | null | undefined) ?? '';
  const limite = Number(args.p_limite ?? 50);
  return pendientes
    .filter((p) => String(p.synced_at) > despues)
    .slice(0, limite)
    .map((p) => {
      const cliente = clientes.find((c) => c.id === p.cliente_id);
      // Un cobro repartido: se compara su total con lo esperado de todos sus créditos.
      const cobro = pendientes.filter((o) => o.grupo_pago_id === p.grupo_pago_id);
      const esperadas = [...new Set(cobro.map((o) => o.credito_id))].map(
        (id) => cuotas.find((c) => c.credito_id === id)?.valor ?? null,
      );
      const valor = esperadas.includes(null) ? null : esperadas.reduce<number>((s, v) => s + v!, 0);
      const total = cobro.reduce((s, o) => s + o.monto, 0);
      const foto =
        [p, ...cobro]
          .map((o) => `${String(o.org_id)}/pagos/${o.id}.webp`)
          .find((ruta) => archivos.has(ruta)) ?? null;
      const alertas: ElementoBandeja['alertas'] = [];
      const parecido = pagos.find(
        (o) =>
          o.id !== p.id &&
          o.grupo_pago_id !== p.grupo_pago_id &&
          digitos(o.referencia) === digitos(p.referencia),
      );
      if (parecido && digitos(p.referencia)) {
        alertas.push({
          codigo: 'referencia_parecida',
          texto: `La referencia se parece a otra ya registrada: ${String(parecido.referencia)}`,
        });
      }
      if (
        pagos.some((o) => o.cliente_id === p.cliente_id && o.estado_verificacion === 'rechazado')
      ) {
        alertas.push({
          codigo: 'rechazos_previos',
          texto: 'Este cliente ya tuvo pagos rechazados',
        });
      }
      if (valor !== null && total !== valor) {
        alertas.push({
          codigo: 'monto_distinto',
          texto: `El monto (${pesosTxt(total)}) es distinto a la cuota esperada (${pesosTxt(valor)})`,
        });
      }
      if (p.cuenta_destino === 'cobrador') {
        alertas.push({
          codigo: 'cuenta_cobrador',
          texto: 'Entró a la cuenta personal del cobrador',
        });
      }
      if (p.lat != null && cliente?.lat != null) {
        alertas.push({
          codigo: 'lejos',
          texto: 'Se registró a más de 500 m de la ubicación del cliente',
        });
      }
      if (cajaCerrada(p.sesion_caja_id)) {
        alertas.push({
          codigo: 'caja_cerrada',
          texto:
            'La caja de esa jornada ya está cerrada: si rechazas, revisa el reintegro al cobrador',
        });
      }
      if (!foto) alertas.push({ codigo: 'sin_foto', texto: 'Sin foto del comprobante' });
      return {
        pago: {
          id: p.id,
          monto: p.monto,
          banco: p.banco ?? null,
          referencia: p.referencia ?? null,
          cuenta_destino: p.cuenta_destino as 'negocio' | 'cobrador',
          grupo_pago_id: String(p.grupo_pago_id),
          client_created_at: (p.client_created_at as string | undefined) ?? null,
          synced_at: String(p.synced_at),
          lat: (p.lat as number | null) ?? null,
          lng: (p.lng as number | null) ?? null,
          foto_path: foto,
        },
        cliente: {
          id: String(p.cliente_id),
          nombre: cliente?.nombre ?? 'Cliente',
          apodo: cliente?.apodo ?? null,
        },
        cobrador: { id: 'demo-cobrador', nombre: 'Cobrador de demostración' },
        ruta: { id: String(p.ruta_id), nombre: 'Ruta Centro (ficticia)' },
        cuota_esperada: valor,
        total_pendientes: pendientes.length,
        alertas,
      };
    });
}
