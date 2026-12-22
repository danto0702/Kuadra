/** `crear_credito` y `renovar_credito` en memoria, con las validaciones de la migración 530. */
import type { Persona, PlantillaAdmin } from './admin';
import { ErrorApi } from './api';
import type { CajaDemo } from './cajaDemo';
import type { Cliente, Credito, Cuota, Organizacion, Rol } from './tipos';

export interface CreditoDemo extends Credito {
  estado?: 'activo' | 'refinanciado';
  /** Solicitud con la que se creó, para los reintentos idempotentes. */
  solicitud?: string;
  fecha_inicio?: string;
}

export interface ContextoCreditos {
  rol: Rol;
  perfilId: string;
  org: Organizacion;
  clientes: readonly Cliente[];
  creditos: CreditoDemo[];
  cuotas: Cuota[];
  personas: readonly Persona[];
  plantillas: readonly PlantillaAdmin[];
  rutas: ReadonlyArray<{ id: string; cobrador_id: string | null }>;
  caja: CajaDemo;
  compensar(anterior: CreditoDemo, monto: number): void;
}

const invalido = (m: string) => new ErrorApi(400, m, '22023');
const prohibido = (m: string) => new ErrorApi(403, m, '42501');
const estadoMalo = (m: string) => new ErrorApi(409, m, '55000');

interface Solicitud {
  id: string;
  org_id: string;
  cliente_id: string;
  ruta_id: string;
  plantilla_id: string | null;
  condiciones: Record<string, unknown>;
  capital: number;
  interes_total: number;
  fecha_inicio: string;
  refinanciado_desde_id?: string;
  cuotas: Array<{ numero: number; vencimiento: string; valor: number }>;
  desembolso?: { metodo?: string; sesion_caja_id?: string };
}

export function crearCreditoDemo(
  ctx: ContextoCreditos,
  p: Record<string, unknown>,
  renovacion: boolean,
): string {
  const s = p as unknown as Solicitud;
  if (!s.id || !s.cliente_id || !s.ruta_id || !s.fecha_inicio || !s.condiciones) {
    throw invalido('Faltan campos obligatorios');
  }
  if (renovacion && !s.refinanciado_desde_id) {
    throw invalido('La renovacion exige refinanciado_desde_id');
  }
  const cuotas = s.cuotas ?? [];
  if (cuotas.length === 0) throw invalido('cuotas debe ser una lista no vacia');
  const metodo = s.desembolso?.metodo ?? 'ninguno';
  const ruta = ctx.rutas.find((r) => r.id === s.ruta_id);
  const visible = !!ruta && (ctx.rol !== 'cobrador' || ruta.cobrador_id === ctx.perfilId);
  if (s.org_id !== ctx.org.id || ctx.rol === 'bodeguero' || !visible) {
    throw prohibido('Sin permiso para crear creditos en esta ruta');
  }
  if (ctx.rol === 'cobrador' && ctx.org.config.cobrador_crea_creditos !== true) {
    throw prohibido('La organizacion no permite que el cobrador cree creditos');
  }
  const huella = JSON.stringify({ ...p, desembolso: undefined });
  const existente = ctx.creditos.find((c) => c.id === s.id);
  if (existente) {
    if (existente.solicitud === huella) return s.id;
    throw new ErrorApi(409, 'Ya existe un credito con ese id y datos distintos', '23505');
  }
  if (!Number.isSafeInteger(s.capital) || s.capital <= 0 || s.interes_total < 0) {
    throw invalido('capital debe ser > 0 e interes_total >= 0');
  }
  let previa = s.fecha_inicio;
  cuotas.forEach((q, i) => {
    if (q.numero !== i + 1) throw invalido('Los numeros de cuota deben ser consecutivos');
    if (!(q.vencimiento > previa)) {
      throw invalido('Los vencimientos deben ser estrictamente crecientes');
    }
    if (!Number.isInteger(q.valor) || q.valor <= 0) {
      throw invalido('Todas las cuotas deben tener valor > 0');
    }
    previa = q.vencimiento;
  });
  if (cuotas.reduce((a, q) => a + q.valor, 0) !== s.capital + s.interes_total) {
    throw invalido('La suma de las cuotas debe ser igual a capital + interes_total');
  }
  const cliente = ctx.clientes.find((c) => c.id === s.cliente_id);
  if (!cliente || cliente.ruta_id !== s.ruta_id) throw invalido('El cliente no existe en esa ruta');
  if (cliente.bloqueado && ctx.rol !== 'admin') {
    throw prohibido('Cliente bloqueado: solo un administrador puede otorgarle credito');
  }
  if (s.plantilla_id && !ctx.plantillas.some((t) => t.id === s.plantilla_id)) {
    throw invalido('La plantilla no existe en la organizacion');
  }
  if (ctx.rol === 'cobrador') {
    const tope = ctx.personas.find((x) => x.perfil_id === ctx.perfilId)?.tope_credito;
    if (tope != null && s.capital > tope) {
      throw prohibido(`El capital supera el tope de credito del cobrador (${tope})`);
    }
    const cupo = cliente.cupo ?? 0;
    if (cupo > 0 && s.capital > cupo) {
      throw prohibido(`El capital supera el cupo del cliente (${cupo})`);
    }
  }

  let anterior: CreditoDemo | undefined;
  let saldo = 0;
  if (s.refinanciado_desde_id) {
    anterior = ctx.creditos.find((c) => c.id === s.refinanciado_desde_id);
    if (!anterior) throw invalido('El credito a refinanciar no existe en la organizacion');
    if (anterior.cliente_id !== s.cliente_id) {
      throw invalido('El credito a refinanciar es de otro cliente');
    }
    if (renovacion) {
      const id = anterior.id;
      saldo = ctx.cuotas
        .filter((q) => q.credito_id === id)
        .reduce((a, q) => a + q.valor - q.pagado, 0);
      if ((anterior.estado ?? 'activo') !== 'activo' || saldo <= 0) {
        throw estadoMalo('Solo se renueva un credito activo');
      }
    }
  }
  const efectivo = s.capital - saldo;
  if (efectivo < 0) {
    throw invalido(`El saldo del credito anterior (${saldo}) supera el nuevo capital`);
  }
  if (metodo === 'efectivo') {
    if (!s.desembolso?.sesion_caja_id) {
      throw invalido('El desembolso en efectivo exige sesion_caja_id');
    }
    const sesion = ctx.caja.sesiones.find((x) => x.id === s.desembolso?.sesion_caja_id);
    if (!sesion || sesion.ruta_id !== s.ruta_id) {
      throw invalido('La sesion de caja no existe en esa ruta');
    }
    if (sesion.estado === 'cerrada' || (sesion.estado === 'precerrada' && ctx.rol === 'cobrador')) {
      throw estadoMalo('La sesion de caja no admite registros (cerrada o en precierre)');
    }
  }

  ctx.creditos.push({
    id: s.id,
    org_id: s.org_id,
    cliente_id: s.cliente_id,
    ruta_id: s.ruta_id,
    capital: s.capital,
    total: s.capital + s.interes_total,
    num_cuotas: cuotas.length,
    condiciones: s.condiciones,
    fecha_inicio: s.fecha_inicio,
    solicitud: huella,
  });
  for (const q of cuotas) {
    ctx.cuotas.push({ id: `${s.id}-${q.numero}`, credito_id: s.id, pagado: 0, ...q });
  }
  if (renovacion && anterior) {
    ctx.compensar(anterior, saldo);
    anterior.estado = 'refinanciado';
  }
  if (metodo === 'efectivo' && efectivo > 0) {
    ctx.caja.desembolsar(s.desembolso!.sesion_caja_id!, efectivo);
  }
  return s.id;
}
