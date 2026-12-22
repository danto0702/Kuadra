/** Ecuación de caja calculada en el teléfono (incluye lo que falta por enviar). */
import { ecuacionCaja } from '@kuadra/dominio';
import type { EcuacionCaja } from '@kuadra/dominio';
import type { KuadraDB } from './db';
import type {
  GastoServidor,
  MovimientoLocal,
  MovimientoServidor,
  SesionCajaServidor,
} from './tipos';

export interface CajaLocal {
  ecuacion: EcuacionCaja;
  /** Entregas de la jornada (confirmadas, por confirmar, rechazadas o sin enviar). */
  entregas: Array<MovimientoServidor & Partial<MovimientoLocal>>;
}

export async function cajaLocal(db: KuadraDB, caja: SesionCajaServidor): Promise<CajaLocal> {
  const [pagos, gastosLocales, locales, gastosServidor, movServidor] = await Promise.all([
    db.pagos.toArray(),
    db.gastos.toArray(),
    db.movimientos.toArray(),
    db.leerMeta<GastoServidor[]>('gastos_servidor'),
    db.leerMeta<MovimientoServidor[]>('movimientos_servidor'),
  ]);
  const delServidor = (gastosServidor ?? []).filter((g) => g.sesion_caja_id === caja.id);
  const idsGasto = new Set(delServidor.map((g) => g.id));
  const gastos = [
    ...delServidor.map((g) => ({ ...g, aprobado: !!g.aprobado_en })),
    ...gastosLocales.filter(
      (g) => g.sesion_caja_id === caja.id && g.estado !== 'rechazado' && !idsGasto.has(g.id),
    ),
  ];
  const movimientos = (movServidor ?? []).filter((m) => m.sesion_caja_id === caja.id);
  const idsMov = new Set(movimientos.map((m) => m.id));
  const pendientes = locales.filter((m) => m.sesion_caja_id === caja.id && !idsMov.has(m.id));
  const ecuacion = ecuacionCaja(
    caja.base_inicial,
    pagos
      .filter((p) => p.sesion_caja_id === caja.id && p.estado !== 'rechazado')
      .map((p) => ({
        monto: p.monto,
        metodo: p.metodo,
        cuenta_destino: p.cuenta_destino,
        anulado: !!p.anulado_en,
        rechazado: p.estado_verificacion === 'rechazado',
      })),
    gastos,
    movimientos,
  );
  return {
    ecuacion,
    entregas: [
      ...movimientos.filter((m) => m.tipo === 'entrega_parcial'),
      ...pendientes.filter((m) => m.estado !== 'rechazado'),
    ],
  };
}
