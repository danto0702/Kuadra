import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { hoyISO } from '../datos/reloj';
import { construirRuta } from '../datos/ruta';
import type { FilaRuta, ResumenRuta } from '../datos/ruta';
import type {
  ClienteLocal,
  Organizacion,
  PagoLocal,
  PlanLocal,
  PlanVisitas,
  SesionCajaServidor,
} from '../datos/tipos';
import { useApp } from './contexto';

export interface DatosRuta {
  cargando: boolean;
  filas: FilaRuta[];
  resumen: ResumenRuta;
  caja: SesionCajaServidor | null;
  org: Organizacion | undefined;
  hoy: string;
  pagos: PagoLocal[];
  clientes: ClienteLocal[];
  plan: PlanVisitas | null;
}

const VACIO: ResumenRuta = { cobrado: 0, esperado: 0, porCobrar: 0 };

/**
 * Ruta del día calculada desde la base local (con saldo provisional). Se actualiza sola.
 * Con `miOrden`, las paradas de hoy salen en el orden guardado en el mapa.
 */
export function useRuta({ miOrden = false }: { miOrden?: boolean } = {}): DatosRuta {
  const { db } = useApp();
  const datos = useLiveQuery(async () => {
    const [clientes, creditos, cuotas, pagos, caja, org, plan] = await Promise.all([
      db.clientes.toArray(),
      db.creditos.toArray(),
      db.cuotas.toArray(),
      db.pagos.toArray(),
      db.leerMeta<SesionCajaServidor | null>('sesion_caja'),
      db.leerMeta<Organizacion>('org'),
      db.leerMeta<PlanLocal | null>('plan_ruta'),
    ]);
    return { clientes, creditos, cuotas, pagos, caja: caja ?? null, org, plan: plan?.plan ?? null };
  }, [db]);

  const hoy = hoyISO(Date.now(), datos?.org?.zona_horaria);
  const ruta = useMemo(() => {
    if (!datos) return null;
    const dias = datos.org?.config.dias_gracia;
    return construirRuta({
      clientes: datos.clientes,
      creditos: datos.creditos,
      cuotas: datos.cuotas,
      pagos: datos.pagos,
      hoy,
      sesionCajaId: datos.caja?.id ?? null,
      diasGracia: typeof dias === 'number' ? dias : undefined,
      plan: miOrden ? datos.plan : null,
    });
  }, [datos, hoy, miOrden]);

  return {
    cargando: !datos,
    filas: ruta?.filas ?? [],
    resumen: ruta?.resumen ?? VACIO,
    caja: datos?.caja ?? null,
    org: datos?.org,
    hoy,
    pagos: datos?.pagos ?? [],
    clientes: datos?.clientes ?? [],
    plan: datos?.plan ?? null,
  };
}

/** Hora actual que se refresca cada `cadaMs` (para ventanas de tiempo en pantalla). */
export function useAhora(cadaMs = 5000): number {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setAhora(Date.now()), cadaMs);
    return () => window.clearInterval(t);
  }, [cadaMs]);
  return ahora;
}
