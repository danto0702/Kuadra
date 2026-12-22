import { aplicarOrden, diasMora } from '@kuadra/dominio';
import { coincide, textoBusqueda } from './busqueda';
import { pesosTxt } from './formato';
import { hoyISO } from './reloj';
import { cuotasConPendientes, pagoVigente, saldoDe } from './saldo';
import type { CuotaVista } from './saldo';
import type { ClienteLocal, Credito, Cuota, PagoLocal, PlanVisitas } from './tipos';

export type EstadoFila = 'cobrado' | 'por-verificar' | 'mora' | 'parcial' | null;

/** Un crédito del cliente con saldo pendiente (provisional). */
export interface CreditoFila {
  credito: Credito;
  cuotas: CuotaVista[];
  saldo: number;
  /** La cuota abierta más antigua. */
  cuota: CuotaVista;
  porCobrarHoy: boolean;
  diasMora: number;
}

export interface FilaRuta {
  cliente: ClienteLocal;
  /** Créditos con saldo; primero el principal (el de la cuota abierta más antigua). */
  creditos: CreditoFila[];
  credito: Credito | null;
  /** Cuotas del crédito principal (con saldo provisional). */
  cuotas: CuotaVista[];
  saldoTotal: number;
  cuotaACobrar: CuotaVista | null;
  /**
   * Monto preseleccionado al cobrar: la cuota abierta más antigua de cada crédito por cobrar hoy;
   * si ninguno, la próxima del principal.
   */
  montoSugerido: number;
  /** Hay saldo de una cuota que venció o vence hoy. */
  porCobrarHoy: boolean;
  /** Saldo exigible hoy (cuotas con vencimiento ≤ hoy). */
  exigibleHoy: number;
  /** La mayor mora entre los créditos. */
  diasMora: number;
  cobradoHoy: number;
  pagosHoy: PagoLocal[];
  estado: EstadoFila;
  /** Texto en el que busca la búsqueda instantánea. */
  texto: string;
  /** Número de parada de hoy según el orden guardado; null sin orden o si no se visita hoy. */
  parada: number | null;
}

export interface ResumenRuta {
  cobrado: number;
  esperado: number;
  porCobrar: number;
}

export interface EntradaRuta {
  clientes: readonly ClienteLocal[];
  creditos: readonly Credito[];
  cuotas: readonly Cuota[];
  pagos: readonly PagoLocal[];
  hoy: string;
  sesionCajaId: string | null;
  diasGracia?: number;
  /** Si trae un orden, las paradas de hoy van primero y numeradas. */
  plan?: PlanVisitas | null;
}

/** Se visita hoy sin que nadie lo marque: por cobrar, o ya cobrado hoy en la calle. */
export function visitaPorDefecto(f: FilaRuta): boolean {
  return f.porCobrarHoy || f.pagosHoy.some((p) => p.origen !== 'oficina');
}

/** Paradas de hoy en el orden guardado; las que no estaban en él quedan al final. */
export function paradasDeHoy(
  filas: readonly FilaRuta[],
  plan: PlanVisitas | null | undefined,
  hoy: string,
): FilaRuta[] {
  const sel = plan?.seleccion?.fecha === hoy ? plan.seleccion : null;
  const incluidos = new Set(sel?.incluidos);
  const excluidos = new Set(sel?.excluidos);
  const porId = new Map(
    filas
      .filter(
        (f) => !excluidos.has(f.cliente.id) && (visitaPorDefecto(f) || incluidos.has(f.cliente.id)),
      )
      .map((f) => [f.cliente.id, f]),
  );
  return aplicarOrden([...porId.keys()], plan?.orden ?? []).map((id) => porId.get(id)!);
}

export function construirRuta(e: EntradaRuta): { filas: FilaRuta[]; resumen: ResumenRuta } {
  const porCredito = cuotasConPendientes(e.cuotas, e.pagos);
  const creditosDe = new Map<string, Credito[]>();
  for (const c of e.creditos) {
    const l = creditosDe.get(c.cliente_id);
    if (l) l.push(c);
    else creditosDe.set(c.cliente_id, [c]);
  }
  const pagosDe = new Map<string, PagoLocal[]>();
  for (const p of e.pagos) {
    // Los pagos de oficina no tienen sesión de caja: cuentan el día en que se registran.
    if (p.origen === 'oficina') {
      if (hoyISO(p.creado_ms) !== e.hoy) continue;
    } else if (e.sesionCajaId && p.sesion_caja_id !== e.sesionCajaId) continue;
    const l = pagosDe.get(p.cliente_id);
    if (l) l.push(p);
    else pagosDe.set(p.cliente_id, [p]);
  }

  let cobradoTotal = 0;
  let exigibleTotal = 0;
  const filas: FilaRuta[] = e.clientes.map((cliente) => {
    let saldoTotal = 0;
    let exigible = 0;
    const abiertos: CreditoFila[] = [];
    for (const cr of creditosDe.get(cliente.id) ?? []) {
      const cuotas = porCredito.get(cr.id) ?? [];
      saldoTotal += saldoDe(cuotas);
      for (const c of cuotas) if (c.saldo > 0 && c.vencimiento <= e.hoy) exigible += c.saldo;
      const cuota = cuotas
        .filter((c) => c.saldo > 0)
        .sort((a, b) => a.vencimiento.localeCompare(b.vencimiento) || a.numero - b.numero)[0];
      if (!cuota) continue;
      const gracia = cr.condiciones?.dias_gracia ?? e.diasGracia ?? 0;
      abiertos.push({
        credito: cr,
        cuotas,
        saldo: saldoDe(cuotas),
        cuota,
        porCobrarHoy: cuota.vencimiento <= e.hoy,
        diasMora: diasMora(cuotas, e.hoy, gracia),
      });
    }
    // Orden estable: ante el mismo vencimiento manda el que venía primero.
    abiertos.sort((a, b) => a.cuota.vencimiento.localeCompare(b.cuota.vencimiento));
    const principal = abiertos[0] ?? null;
    const cuotaACobrar = principal?.cuota ?? null;
    const porCobrarHoy = abiertos.some((a) => a.porCobrarHoy);
    const mora = Math.max(0, ...abiertos.map((a) => a.diasMora));
    const deHoy = abiertos.filter((a) => a.porCobrarHoy).reduce((s, a) => s + a.cuota.saldo, 0);
    const pagosHoy = (pagosDe.get(cliente.id) ?? []).filter(pagoVigente);
    const cobradoHoy = pagosHoy.reduce((s, p) => s + p.monto, 0);
    // El total "Cobrado hoy" del cobrador no incluye lo que entró por la oficina.
    cobradoTotal += pagosHoy.filter((p) => p.origen !== 'oficina').reduce((s, p) => s + p.monto, 0);
    exigibleTotal += exigible;

    let estado: EstadoFila = null;
    if (pagosHoy.length > 0) {
      if (porCobrarHoy) estado = 'parcial';
      else if (pagosHoy.some((p) => p.estado_verificacion === 'por_verificar')) {
        estado = 'por-verificar';
      } else estado = 'cobrado';
    } else if (mora > 0) estado = 'mora';

    return {
      cliente,
      creditos: abiertos,
      credito: principal?.credito ?? null,
      cuotas: principal?.cuotas ?? [],
      saldoTotal,
      cuotaACobrar,
      montoSugerido: porCobrarHoy ? deHoy : (cuotaACobrar?.saldo ?? 0),
      porCobrarHoy,
      exigibleHoy: exigible,
      diasMora: mora,
      cobradoHoy,
      pagosHoy,
      estado,
      texto: textoBusqueda(cliente),
      parada: null,
    };
  });

  // Por cobrar hoy primero (más mora arriba), luego el resto por nombre del negocio.
  filas.sort((a, b) => {
    if (a.porCobrarHoy !== b.porCobrarHoy) return a.porCobrarHoy ? -1 : 1;
    if (a.diasMora !== b.diasMora) return b.diasMora - a.diasMora;
    const na = a.cliente.apodo_n || a.cliente.nombre_n;
    const nb = b.cliente.apodo_n || b.cliente.nombre_n;
    return na.localeCompare(nb, 'es');
  });

  let ordenadas = filas;
  if (e.plan?.orden.length) {
    const paradas = paradasDeHoy(filas, e.plan, e.hoy);
    const enRuta = new Set(paradas);
    paradas.forEach((f, i) => (f.parada = i + 1));
    ordenadas = [...paradas, ...filas.filter((f) => !enRuta.has(f))];
  }

  return {
    filas: ordenadas,
    resumen: {
      cobrado: cobradoTotal,
      esperado: exigibleTotal + cobradoTotal,
      porCobrar: filas.filter((f) => f.porCobrarHoy).length,
    },
  };
}

export function filtrarFilas(filas: readonly FilaRuta[], consulta: string): FilaRuta[] {
  return filas.filter((f) => coincide(f.texto, consulta));
}

/** Nombre corto de cada crédito para distinguirlos: por el capital, numerado si se repite. */
export function etiquetasCreditos(creditos: readonly Credito[]): Map<string, string> {
  const vistos = new Map<string, number>();
  const salida = new Map<string, string>();
  for (const c of [...creditos].sort((a, b) => a.id.localeCompare(b.id))) {
    const valor = c.capital ?? c.total;
    const base = valor ? `crédito de ${pesosTxt(valor)}` : 'crédito';
    const n = (vistos.get(base) ?? 0) + 1;
    vistos.set(base, n);
    salida.set(c.id, n > 1 ? `${base} (${n})` : base);
  }
  return salida;
}
