/**
 * La ecuación de caja física. Es la misma que aplica el servidor (kuadra.terminos_caja):
 *   esperado = base + inyecciones + efectivo + digital a cuenta del cobrador
 *              - desembolsos en efectivo - gastos aprobados - entregas parciales confirmadas
 * Todo en pesos enteros.
 */
export interface PagoCaja {
  monto: number;
  metodo: 'efectivo' | 'digital' | 'compensacion';
  cuenta_destino?: 'negocio' | 'cobrador' | null;
  anulado?: boolean;
  rechazado?: boolean;
}

export interface GastoCaja {
  monto: number;
  requiere_aprobacion?: boolean;
  aprobado?: boolean;
  rechazado?: boolean;
}

export interface MovimientoCaja {
  tipo: 'base_inicial' | 'inyeccion' | 'entrega_parcial' | 'desembolso_credito';
  monto: number;
  estado_confirmacion?: 'confirmado' | 'por_confirmar' | 'rechazado';
}

export interface TerminosCaja {
  base_inicial: number;
  inyecciones: number;
  efectivo: number;
  digital_cobrador: number;
  desembolsos: number;
  gastos_aprobados: number;
  entregas_parciales: number;
}

export interface EcuacionCaja extends TerminosCaja {
  esperado: number;
}

export function esperadoDe(t: TerminosCaja): number {
  return (
    t.base_inicial +
    t.inyecciones +
    t.efectivo +
    t.digital_cobrador -
    t.desembolsos -
    t.gastos_aprobados -
    t.entregas_parciales
  );
}

const sumar = <T extends { monto: number }>(lista: readonly T[], si: (x: T) => boolean): number =>
  lista.reduce((s, x) => (si(x) ? s + x.monto : s), 0);

export function ecuacionCaja(
  baseInicial: number,
  pagos: readonly PagoCaja[],
  gastos: readonly GastoCaja[],
  movimientos: readonly MovimientoCaja[],
): EcuacionCaja {
  const vigente = (p: PagoCaja) => !p.anulado && !p.rechazado;
  const t: TerminosCaja = {
    base_inicial: baseInicial,
    inyecciones: sumar(movimientos, (m) => m.tipo === 'inyeccion'),
    efectivo: sumar(pagos, (p) => vigente(p) && p.metodo === 'efectivo'),
    digital_cobrador: sumar(
      pagos,
      (p) => vigente(p) && p.metodo === 'digital' && p.cuenta_destino === 'cobrador',
    ),
    desembolsos: sumar(movimientos, (m) => m.tipo === 'desembolso_credito'),
    gastos_aprobados: sumar(
      gastos,
      (g) => !g.rechazado && (!g.requiere_aprobacion || g.aprobado === true),
    ),
    entregas_parciales: sumar(
      movimientos,
      (m) =>
        m.tipo === 'entrega_parcial' && (m.estado_confirmacion ?? 'confirmado') === 'confirmado',
    ),
  };
  return { ...t, esperado: esperadoDe(t) };
}
