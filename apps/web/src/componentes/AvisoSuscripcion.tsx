import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router';
import { useApp } from '../app/contexto';
import { useSuscripcion } from '../app/useSuscripcion';
import { hoyISO } from '../datos/reloj';
import { avisoSuscripcion, textoEnCola } from '../datos/suscripcion';
import type { Organizacion } from '../datos/tipos';
import { Boton, Icono } from '../ui';

/** Aviso del plan en todas las pantallas. Se puede cerrar, salvo en solo lectura. */
export function AvisoSuscripcion() {
  const { db, contexto } = useApp();
  const { suscripcion, pausada, soloLectura } = useSuscripcion();
  const datos = useLiveQuery(async () => {
    const [cola, cerrado, org] = await Promise.all([
      db.outbox.where('estado').equals('pendiente').toArray(),
      db.leerMeta<string>('aviso_plan_cerrado'),
      db.leerMeta<Organizacion>('org'),
    ]);
    const cobros = new Set(
      cola.filter((i) => i.tabla === 'pagos').map((i) => String(i.fila.grupo_pago_id)),
    ).size;
    return {
      cobros,
      otros: cola.filter((i) => i.tabla !== 'pagos').length,
      cerrado: cerrado ?? '',
      zona: org?.zona_horaria,
    };
  }, [db]);
  if (!datos) return null;
  const aviso = avisoSuscripcion(suscripcion, hoyISO(Date.now(), datos.zona), pausada);
  if (!aviso) return null;
  const clave = `${aviso.tipo}:${suscripcion?.vigente_hasta ?? ''}`;
  if (aviso.tipo !== 'solo_lectura' && datos.cerrado === clave) return null;
  const enCola = soloLectura ? textoEnCola(datos.cobros, datos.otros) : null;
  return (
    <div className="aviso-plan" role="status" data-testid="aviso-plan">
      <Icono id={aviso.tipo === 'solo_lectura' ? 'lock' : 'alert'} />
      <div className="aviso-plan__texto">
        <p>{aviso.texto}</p>
        {enCola ? <p>{enCola}</p> : null}
        {contexto?.rol === 'admin' ? (
          <Link to="/plan" className="aviso-plan__enlace">
            Ver mi plan
          </Link>
        ) : (
          <p>Avisa a tu administrador.</p>
        )}
      </div>
      {aviso.tipo === 'solo_lectura' ? null : (
        <Boton variante="fantasma" onClick={() => void db.guardarMeta('aviso_plan_cerrado', clave)}>
          Cerrar aviso
        </Boton>
      )}
    </div>
  );
}
