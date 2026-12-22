/**
 * Reportes, exportación y estado de cuenta de la API simulada: se calculan sobre los DATOS
 * FICTICIOS con las definiciones y permisos de docs/REPORTES.md.
 */
import { diasMora, diferenciaDias, rangoAging, razonBp, sumarDias } from '@kuadra/dominio';
import { ErrorApi } from './api';
import type { CajaDemo } from './cajaDemo';
import { CONJUNTOS } from './reportes';
import type { Conjunto, EstadoCuenta, FilaExportada, Indicadores } from './reportes';
import type { Cliente, Cuota, Rol } from './tipos';

export interface CreditoRep {
  id: string;
  cliente_id: string;
  ruta_id: string;
  fecha_inicio: string;
  capital: number;
  total: number;
  anulado?: boolean;
}

export interface PagoRep {
  id: string;
  credito_id: string;
  cliente_id: string;
  ruta_id: string;
  fecha: string;
  instante: string;
  metodo: string;
  cuenta_destino: string | null;
  banco: string | null;
  referencia: string | null;
  monto: number;
  verificacion: string;
  anulado: boolean;
  motivo: string | null;
  origen: string;
}

export interface GastoRep {
  id: string;
  ruta_id: string;
  fecha: string;
  categoria: string;
  monto: number;
  nota: string | null;
  estado: 'aprobado' | 'por_aprobar' | 'rechazado';
}

export interface DatosDemo {
  clientes: Cliente[];
  creditos: CreditoRep[];
  cuotas: Cuota[];
  pagos: PagoRep[];
  gastos: GastoRep[];
}

export interface ContextoReportes extends DatosDemo {
  orgId: string;
  orgNombre: string;
  zona: string;
  rol: Rol;
  hoy: string;
  ahora: string;
  diasGracia: number;
  caja: CajaDemo;
}

const id = (tipo: string, n: number) => `${tipo}-0000-4000-8000-${String(n).padStart(12, '0')}`;

/**
 * Historia ficticia: créditos ya pagados de los clientes de la ruta principal, algo de cartera en
 * las demás rutas y gastos de los últimos meses. Vive aparte: no cambia la ruta ni la caja.
 */
export function historialDemo(
  hoy: string,
  clientes: readonly Cliente[],
  rutas: ReadonlyArray<{ id: string }>,
): DatosDemo {
  const h: DatosDemo = { clientes: [], creditos: [], cuotas: [], pagos: [], gastos: [] };
  let nPago = 0;
  const credito = (
    c: CreditoRep,
    valor: number,
    pagadas: number,
    atrasoCada: number,
    semilla: number,
  ) => {
    h.creditos.push(c);
    for (let k = 1; k <= 24; k += 1) {
      const vencimiento = sumarDias(c.fecha_inicio, k);
      h.cuotas.push({
        id: `${c.id}-${k}`,
        credito_id: c.id,
        numero: k,
        vencimiento,
        valor,
        pagado: k <= pagadas ? valor : 0,
      });
      if (k > pagadas) continue;
      const tarde = (semilla + k) % atrasoCada === 0 ? sumarDias(vencimiento, 1) : vencimiento;
      const fecha = tarde < hoy ? tarde : sumarDias(hoy, -1);
      const digital = (semilla + k) % 4 === 0;
      nPago += 1;
      h.pagos.push({
        id: id('0000f300', nPago),
        credito_id: c.id,
        cliente_id: c.cliente_id,
        ruta_id: c.ruta_id,
        fecha,
        instante: `${fecha}T17:00:00.000Z`,
        metodo: digital ? 'digital' : 'efectivo',
        cuenta_destino: digital ? 'negocio' : null,
        banco: digital ? 'Nequi' : null,
        referencia: digital ? `H${70_000 + nPago}` : null,
        monto: valor,
        verificacion: digital ? 'verificado' : 'no_aplica',
        anulado: false,
        motivo: null,
        origen: 'campo',
      });
    }
  };

  clientes.forEach((c, i) => {
    credito(
      {
        id: id('0000d002', i + 1),
        cliente_id: c.id,
        ruta_id: c.ruta_id,
        fecha_inicio: sumarDias(hoy, -(45 + ((i * 13) % 180))),
        capital: 100_000,
        total: 120_000,
      },
      5000,
      24,
      5,
      i,
    );
  });

  // [días desde el desembolso, días de mora]
  const perfiles = [
    [10, 0],
    [18, 0],
    [20, 4],
    [28, 12],
    [35, 22],
    [60, 45],
  ] as const;
  rutas.slice(1, 4).forEach((ruta, r) => {
    perfiles.forEach(([dias, mora], j) => {
      const n = r * 10 + j + 1;
      const cliente: Cliente = {
        id: id('0000c002', n),
        org_id: clientes[0]?.org_id ?? '',
        ruta_id: ruta.id,
        nombre: `Cliente ficticio ${r + 2}-${j + 1}`,
        apodo: `Negocio ficticio ${r + 2}-${j + 1}`,
        documento: String(2_000_000_000 + n),
        telefono: String(3_100_000_000 + n),
        direccion: `Carrera ${n} (ficticia)`,
        lat: null,
        lng: null,
      };
      h.clientes.push(cliente);
      credito(
        {
          id: id('0000d003', n),
          cliente_id: cliente.id,
          ruta_id: ruta.id,
          fecha_inicio: sumarDias(hoy, -dias),
          capital: 200_000 + r * 50_000,
          total: 240_000 + r * 60_000,
        },
        10_000 + r * 2500,
        mora > 0 ? dias - mora - 1 : Math.min(dias - 1, 23),
        7,
        n,
      );
    });
  });

  let nGasto = 0;
  rutas.slice(0, 3).forEach((ruta, r) => {
    for (let d = 1 + r; d <= 200; d += r === 0 ? 3 : 7) {
      nGasto += 1;
      h.gastos.push({
        id: id('0000b800', nGasto),
        ruta_id: ruta.id,
        fecha: sumarDias(hoy, -d),
        categoria: d % 2 ? 'gasolina' : 'alimentacion',
        monto: 3000 + (d % 5) * 1000,
        nota: null,
        estado: 'aprobado',
      });
    }
  });
  return h;
}

const sinPermiso = () => new ErrorApi(403, 'Sin permiso', '42501');
const invalido = (m: string) => new ErrorApi(400, m, '22023');

/** Rutas que ve cada rol en la demostración: el supervisor supervisa las dos primeras. */
function rutasVisibles(c: ContextoReportes, rutaId: unknown) {
  if (c.rol !== 'admin' && c.rol !== 'supervisor') throw sinPermiso();
  const visibles = c.rol === 'admin' ? c.caja.rutas : c.caja.rutas.slice(0, 2);
  if (!rutaId) return visibles;
  const una = visibles.filter((r) => r.id === rutaId);
  if (una.length === 0) throw sinPermiso();
  return una;
}

const vigente = (p: PagoRep) => !p.anulado && p.verificacion !== 'rechazado';
/** La compensación de una renovación no es plata: no cuenta como recaudo ni como interés. */
const esDinero = (p: PagoRep) => vigente(p) && p.metodo !== 'compensacion';
const estadoDe = (cr: CreditoRep, saldo: number) =>
  cr.anulado ? 'anulado' : saldo > 0 ? 'activo' : 'pagado';
const suma = <T>(l: readonly T[], f: (x: T) => number) => l.reduce((s, x) => s + f(x), 0);

interface Saldos {
  cuotas: Cuota[];
  pagado: number;
  saldo: number;
  saldoCapital: number;
  diasMora: number;
}

function saldosDe(c: ContextoReportes): (cr: CreditoRep) => Saldos {
  const porCredito = new Map<string, Cuota[]>();
  for (const q of c.cuotas) {
    const l = porCredito.get(q.credito_id);
    if (l) l.push(q);
    else porCredito.set(q.credito_id, [q]);
  }
  return (cr) => {
    const cuotas = porCredito.get(cr.id) ?? [];
    const saldo = suma(cuotas, (q) => q.valor - q.pagado);
    return {
      cuotas,
      pagado: suma(cuotas, (q) => q.pagado),
      saldo,
      saldoCapital: Math.floor((saldo * cr.capital) / cr.total),
      diasMora: diasMora(cuotas, c.hoy, c.diasGracia),
    };
  };
}

const interes = (p: PagoRep, cr: CreditoRep | undefined) =>
  cr ? Math.floor((p.monto * (cr.total - cr.capital)) / cr.total) : 0;

function indicadores(c: ContextoReportes, args: Record<string, unknown>): Indicadores {
  const desde = String(args.p_desde);
  const hasta = String(args.p_hasta);
  const rutas = rutasVisibles(c, args.p_ruta_id);
  const dias = diferenciaDias(desde, hasta) + 1;
  if (dias < 1 || dias > 366) throw invalido('Rango inválido');
  const ids = new Set(rutas.map((r) => r.id));
  const porId = new Map(c.creditos.map((x) => [x.id, x]));
  const creditos = c.creditos.filter((x) => ids.has(x.ruta_id) && !x.anulado);
  // Todo el periodo termina hoy como máximo.
  const corte = hasta < c.hoy ? hasta : c.hoy;
  const enPeriodo = (f: string) => f >= desde && f <= corte;
  const pagos = c.pagos.filter((p) => ids.has(p.ruta_id) && esDinero(p) && enPeriodo(p.fecha));
  const gastos = c.gastos.filter(
    (g) => ids.has(g.ruta_id) && g.estado === 'aprobado' && enPeriodo(g.fecha),
  );
  // De un crédito renovado solo se esperan las cuotas que vencían antes de su compensación.
  const compensado = new Map(
    c.pagos
      .filter((p) => vigente(p) && p.metodo === 'compensacion')
      .map((p) => [p.credito_id, p.fecha]),
  );
  const saldos = saldosDe(c);
  const conSaldo = creditos.map((cr) => ({ cr, ...saldos(cr) }));
  const vencen = conSaldo.flatMap((x) =>
    x.cuotas
      .filter(
        (q) => enPeriodo(q.vencimiento) && q.vencimiento < (compensado.get(x.cr.id) ?? '9999'),
      )
      .map((q) => ({ ...q, ruta_id: x.cr.ruta_id })),
  );
  const activos = conSaldo.filter((x) => x.saldo > 0);
  const nuevos = creditos.filter((x) => enPeriodo(x.fecha_inicio));
  const totales = (ps: PagoRep[], gs: GastoRep[], esperado: number) => {
    const recaudado = suma(ps, (p) => p.monto);
    const intereses = suma(ps, (p) => interes(p, porId.get(p.credito_id)));
    const gasto = suma(gs, (g) => g.monto);
    return {
      recaudado,
      esperado,
      efectividad_bp: razonBp(recaudado, esperado),
      intereses,
      gastos: gasto,
      resultado: intereses - gasto,
    };
  };
  const capital = suma(activos, (x) => x.saldoCapital);
  const digitales = pagos.filter((p) => p.metodo === 'digital');
  return {
    desde,
    hasta,
    hoy: c.hoy,
    periodo: {
      ...totales(
        pagos,
        gastos,
        suma(vencen, (q) => q.valor),
      ),
      efectivo: suma(
        pagos.filter((p) => p.metodo === 'efectivo'),
        (p) => p.monto,
      ),
      digital: suma(digitales, (p) => p.monto),
      por_verificar: suma(
        digitales.filter((p) => p.verificacion === 'por_verificar'),
        (p) => p.monto,
      ),
      num_pagos: pagos.length,
      colocado: suma(nuevos, (x) => x.capital),
      creditos_nuevos: nuevos.length,
    },
    cartera: {
      saldo: suma(activos, (x) => x.saldo),
      saldo_capital: capital,
      creditos: activos.length,
      clientes: new Set(activos.map((x) => x.cr.cliente_id)).size,
      par: [0, 7, 15, 30].map((n) => {
        const enRiesgo = suma(
          activos.filter((x) => x.diasMora > n),
          (x) => x.saldoCapital,
        );
        return { dias: n, capital: enRiesgo, bp: razonBp(enRiesgo, capital) };
      }),
      aging: (['al_dia', '1_7', '8_15', '16_30', 'mas_30'] as const).map((rango) => {
        const l = activos.filter((x) => rangoAging(x.diasMora) === rango);
        return { rango, saldo: suma(l, (x) => x.saldo), creditos: l.length };
      }),
    },
    serie: Array.from({ length: Math.max(0, diferenciaDias(desde, corte) + 1) }, (_, i) => {
      const fecha = sumarDias(desde, i);
      return {
        fecha,
        recaudado: suma(
          pagos.filter((p) => p.fecha === fecha),
          (p) => p.monto,
        ),
        esperado: suma(
          vencen.filter((q) => q.vencimiento === fecha),
          (q) => q.valor,
        ),
      };
    }),
    rutas: rutas.map((r) => {
      const l = activos.filter((x) => x.cr.ruta_id === r.id);
      return {
        ruta_id: r.id,
        nombre: r.nombre,
        cobrador: r.cobrador?.nombre ?? null,
        ...totales(
          pagos.filter((p) => p.ruta_id === r.id),
          gastos.filter((g) => g.ruta_id === r.id),
          suma(
            vencen.filter((q) => q.ruta_id === r.id),
            (q) => q.valor,
          ),
        ),
        saldo: suma(l, (x) => x.saldo),
        saldo_mora: suma(
          l.filter((x) => x.diasMora > 0),
          (x) => x.saldo,
        ),
        creditos: l.length,
      };
    }),
  };
}

function filasDe(
  c: ContextoReportes,
  conjunto: Conjunto,
  args: Record<string, unknown>,
): FilaExportada[] {
  const rutas = rutasVisibles(c, args.ruta_id);
  const ids = new Set(rutas.map((r) => r.id));
  const desde = (args.desde as string | null) ?? null;
  const hasta = (args.hasta as string | null) ?? null;
  const enRango = (f: string) => (!desde || f >= desde) && (!hasta || f <= hasta);
  const ruta = new Map(c.caja.rutas.map((r) => [r.id, r]));
  const nombreRuta = (r: string) => ruta.get(r)?.nombre ?? '';
  const cobrador = (r: string) => ruta.get(r)?.cobrador?.nombre ?? '';
  const cliente = new Map(c.clientes.map((x) => [x.id, x]));
  const creditos = c.creditos.filter((x) => ids.has(x.ruta_id));
  const saldos = saldosDe(c);

  switch (conjunto) {
    case 'cartera':
      return creditos.map((cr) => {
        const s = saldos(cr);
        const p = cliente.get(cr.cliente_id);
        const proxima = s.cuotas.find((q) => q.pagado < q.valor);
        return {
          credito_id: cr.id,
          ruta: nombreRuta(cr.ruta_id),
          cobrador: cobrador(cr.ruta_id),
          cliente: p?.nombre ?? '',
          negocio: p?.apodo ?? '',
          documento: p?.documento ?? '',
          telefono: p?.telefono ?? '',
          direccion: p?.direccion ?? '',
          fecha_inicio: cr.fecha_inicio,
          frecuencia: 'diaria',
          estado: estadoDe(cr, s.saldo),
          capital: cr.capital,
          interes_total: cr.total - cr.capital,
          total: cr.total,
          num_cuotas: s.cuotas.length,
          cuotas_pagadas: s.cuotas.filter((q) => q.pagado >= q.valor).length,
          pagado: s.pagado,
          saldo: s.saldo,
          saldo_capital: s.saldoCapital,
          dias_mora: s.diasMora,
          proxima_cuota: proxima?.vencimiento ?? null,
          proxima_cuota_saldo: proxima ? proxima.valor - proxima.pagado : null,
        };
      });
    case 'cuotas':
      return creditos.flatMap((cr) =>
        saldos(cr).cuotas.map((q) => ({
          credito_id: cr.id,
          cliente: cliente.get(cr.cliente_id)?.nombre ?? '',
          ruta: nombreRuta(cr.ruta_id),
          numero: q.numero,
          vencimiento: q.vencimiento,
          valor: q.valor,
          pagado: q.pagado,
          saldo: q.valor - q.pagado,
          estado_credito: estadoDe(cr, saldos(cr).saldo),
        })),
      );
    case 'clientes':
      return c.clientes
        .filter((x) => ids.has(x.ruta_id))
        .map((x) => ({
          cliente_id: x.id,
          ruta: nombreRuta(x.ruta_id),
          nombre: x.nombre,
          negocio: x.apodo ?? '',
          documento: x.documento ?? '',
          telefono: x.telefono ?? '',
          direccion: x.direccion ?? '',
          lat: x.lat,
          lng: x.lng,
          creado_en: `${sumarDias(c.hoy, -240)}T15:00:00.000Z`,
        }));
    case 'pagos':
      return c.pagos
        .filter((p) => ids.has(p.ruta_id) && enRango(p.fecha))
        .map((p) => ({
          pago_id: p.id,
          fecha: p.fecha,
          hora: new Intl.DateTimeFormat('en-GB', {
            timeZone: c.zona,
            hour: '2-digit',
            minute: '2-digit',
          }).format(new Date(p.instante)),
          ruta: nombreRuta(p.ruta_id),
          cobrador: p.origen === 'oficina' ? '' : cobrador(p.ruta_id),
          cliente: cliente.get(p.cliente_id)?.nombre ?? '',
          credito_id: p.credito_id,
          metodo: p.metodo,
          cuenta_destino: p.cuenta_destino,
          banco: p.banco,
          referencia: p.referencia,
          monto: p.monto,
          verificacion: p.verificacion,
          estado: p.anulado ? 'anulado' : p.verificacion === 'rechazado' ? 'rechazado' : 'vigente',
          motivo: p.motivo,
          origen: p.origen,
        }));
    case 'gastos':
      return c.gastos
        .filter((g) => ids.has(g.ruta_id) && enRango(g.fecha))
        .map((g) => ({
          gasto_id: g.id,
          fecha: g.fecha,
          ruta: nombreRuta(g.ruta_id),
          cobrador: cobrador(g.ruta_id),
          categoria: g.categoria,
          monto: g.monto,
          nota: g.nota,
          estado: g.estado,
        }));
    case 'cierres':
      return c.caja.sesiones
        .filter((s) => ids.has(s.ruta_id) && enRango(s.fecha))
        .map((s) => {
          const t = s.terminos ?? c.caja.ecuacion(s);
          return {
            sesion_id: s.id,
            fecha: s.fecha,
            ruta: nombreRuta(s.ruta_id),
            cobrador: cobrador(s.ruta_id),
            estado: s.estado,
            base_inicial: t.base_inicial,
            inyecciones: t.inyecciones,
            efectivo: t.efectivo,
            digital_cobrador: t.digital_cobrador,
            desembolsos: t.desembolsos,
            gastos: t.gastos_aprobados,
            entregas: t.entregas_parciales,
            esperado: s.esperado ?? c.caja.ecuacion(s).esperado,
            contado: s.contado,
            diferencia: s.diferencia,
            resolucion: s.tratamiento,
            nota: s.nota_cierre,
          };
        });
    case 'movimientos_caja':
      return c.caja.movimientos.flatMap((m) => {
        const s = c.caja.sesiones.find((x) => x.id === m.sesion_caja_id);
        if (!s || !ids.has(s.ruta_id) || !enRango(s.fecha)) return [];
        return [
          {
            movimiento_id: m.id,
            fecha: s.fecha,
            ruta: nombreRuta(s.ruta_id),
            cobrador: cobrador(s.ruta_id),
            tipo: m.tipo,
            monto: m.monto,
            estado: m.estado_confirmacion,
            nota: m.nota,
          },
        ];
      });
  }
}

export function exportarDemo(c: ContextoReportes, args: Record<string, unknown>) {
  const conjunto = args.conjunto as Conjunto;
  if (!CONJUNTOS.includes(conjunto)) throw invalido('Conjunto desconocido');
  const limite = Number(args.limite ?? 1000);
  if (!Number.isInteger(limite) || limite < 1 || limite > 2000) throw invalido('Límite inválido');
  // Cursor opaco: solo sirve para el mismo conjunto y los mismos filtros.
  const marca = JSON.stringify([c.orgId, conjunto, args.desde, args.hasta, args.ruta_id]);
  let inicio = 0;
  if (args.cursor !== null && args.cursor !== undefined) {
    const corte = String(args.cursor).lastIndexOf('#');
    if (String(args.cursor).slice(0, corte) !== marca) throw invalido('Cursor inválido');
    inicio = Number(String(args.cursor).slice(corte + 1));
  }
  const filas = filasDe(c, conjunto, args);
  return {
    conjunto,
    filas: filas.slice(inicio, inicio + limite),
    siguiente: inicio + limite < filas.length ? `${marca}#${inicio + limite}` : null,
  };
}

export function estadoCuentaDemo(c: ContextoReportes, clienteId: unknown): EstadoCuenta {
  const cliente = c.clientes.find((x) => x.id === clienteId);
  if (!cliente || c.rol === 'bodeguero') throw sinPermiso();
  const propias =
    c.rol === 'admin' ? c.caja.rutas : c.caja.rutas.slice(0, c.rol === 'supervisor' ? 2 : 1);
  if (!propias.some((r) => r.id === cliente.ruta_id)) throw sinPermiso();
  const saldos = saldosDe(c);
  return {
    org: { nombre: c.orgNombre, zona_horaria: c.zona },
    emitido_en: c.ahora,
    cliente: {
      id: cliente.id,
      nombre: cliente.nombre,
      apodo: cliente.apodo,
      documento: cliente.documento,
      telefono: cliente.telefono,
    },
    creditos: c.creditos
      .filter(
        (x) => x.cliente_id === cliente.id && !x.anulado && propias.some((r) => r.id === x.ruta_id),
      )
      .sort((a, b) => b.fecha_inicio.localeCompare(a.fecha_inicio))
      .map((cr) => {
        const s = saldos(cr);
        const pagos = c.pagos
          .filter((p) => p.credito_id === cr.id)
          .sort((a, b) => a.instante.localeCompare(b.instante));
        const estado = s.saldo > 0 ? 'activo' : 'pagado';
        const pazYSalvo =
          estado === 'pagado' &&
          !pagos.some((p) => vigente(p) && p.verificacion === 'por_verificar');
        const vigentes = pagos.filter(esDinero);
        return {
          id: cr.id,
          fecha_inicio: cr.fecha_inicio,
          estado,
          capital: cr.capital,
          interes_total: cr.total - cr.capital,
          total: cr.total,
          pagado: s.pagado,
          saldo: s.saldo,
          dias_mora: s.diasMora,
          paz_y_salvo: pazYSalvo,
          pagado_en: pazYSalvo
            ? (vigentes
                .map((p) => p.fecha)
                .sort()
                .at(-1) ?? null)
            : null,
          cuotas: s.cuotas.map((q) => ({
            numero: q.numero,
            vencimiento: q.vencimiento,
            valor: q.valor,
            pagado: q.pagado,
            saldo: q.valor - q.pagado,
          })),
          pagos: pagos.map((p) => ({
            id: p.id,
            fecha: p.fecha,
            metodo: p.metodo,
            banco: p.banco,
            referencia: p.referencia,
            monto: p.monto,
            verificacion: p.verificacion,
            estado: p.anulado
              ? 'anulado'
              : p.verificacion === 'rechazado'
                ? 'rechazado'
                : 'vigente',
          })),
        };
      }),
  };
}

export { indicadores as indicadoresDemo };
