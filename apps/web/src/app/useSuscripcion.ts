import { useLiveQuery } from 'dexie-react-hooks';
import { bloqueada, colaPausada } from '../datos/suscripcion';
import type { Suscripcion } from '../datos/suscripcion';
import { useApp } from './contexto';

export interface DatosSuscripcion {
  suscripcion: Suscripcion | null;
  /** El servidor ya rechazó registros por plan vencido: la cola espera. */
  pausada: boolean;
  /** Según lo último que supo este teléfono. Sin señal y sin saberlo, se deja cobrar. */
  soloLectura: boolean;
}

export function useSuscripcion(): DatosSuscripcion {
  const { db, contexto } = useApp();
  const orgId = contexto?.org_id;
  const datos = useLiveQuery(async () => {
    const [s, pausada] = await Promise.all([
      db.leerMeta<Suscripcion | null>('suscripcion'),
      colaPausada(db),
    ]);
    return { s: s && s.org_id === orgId ? s : null, pausada };
  }, [db, orgId]);
  const suscripcion = datos?.s ?? null;
  const pausada = datos?.pausada ?? false;
  return { suscripcion, pausada, soloLectura: pausada || bloqueada(suscripcion) };
}
