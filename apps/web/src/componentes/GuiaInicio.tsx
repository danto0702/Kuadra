import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router';
import { useApp } from '../app/contexto';
import { ignorarBloqueo } from '../seguridad/cifradoLocal';
import { useEnLinea } from '../app/useEnLinea';
import type { EstadoInicio } from '../datos/admin';
import { Boton, Icono, Tarjeta } from '../ui';

const PASOS: Array<[keyof EstadoInicio, string, string]> = [
  ['ruta', 'Crea tu primera ruta', '/configuracion/rutas'],
  ['cobrador', 'Ponle cobrador a la ruta (puedes ser tú)', '/configuracion/personas'],
  ['plantilla', 'Crea una plantilla de crédito', '/configuracion/plantillas'],
  ['cliente', 'Registra tu primer cliente', '/clientes/nuevo'],
  ['credito', 'Crea el primer crédito desde la ficha del cliente', '/clientes'],
  ['caja', 'Abre la caja del día', '/caja'],
];

interface Guardada {
  org_id: string;
  estado: EstadoInicio;
}

const completa = (e: EstadoInicio) => PASOS.every(([clave]) => e[clave]);

/**
 * Puesta en marcha de una empresa nueva: cada paso con su estado real. Se va al completarse.
 * Con `compacta` (Configuración) los pasos van plegados para no empujar el contenido.
 */
export function GuiaInicio({ compacta = false }: { compacta?: boolean } = {}) {
  const [abierta, setAbierta] = useState(false);
  const { api, db, contexto } = useApp();
  const enLinea = useEnLinea();
  const orgId = contexto?.org_id;
  const [estado, setEstado] = useState<EstadoInicio | null>(null);
  // Cambia cuando llegan datos nuevos a este teléfono.
  const senal = useLiveQuery(async () => {
    const [clientes, creditos, descarga] = await Promise.all([
      db.clientes.count(),
      db.creditos.count(),
      db.leerMeta<string>('ultima_descarga'),
    ]);
    return `${clientes}:${creditos}:${descarga ?? ''}`;
  }, [db]);

  useEffect(() => {
    if (!orgId || senal === undefined) return;
    let vivo = true;
    void (async () => {
      const guardada = await db.leerMeta<Guardada>('guia_inicio');
      const previa = guardada?.org_id === orgId ? guardada.estado : null;
      if (previa && vivo) setEstado(previa);
      if (!enLinea || (previa && completa(previa))) return;
      try {
        const nuevo = await api.admin.estadoInicio(orgId);
        // Un cliente recién registrado puede estar aún en la cola.
        nuevo.cliente ||= (await db.clientes.count()) > 0;
        await db.guardarMeta('guia_inicio', { org_id: orgId, estado: nuevo } satisfies Guardada);
        if (vivo) setEstado(nuevo);
      } catch {
        // Sin respuesta del servidor se deja lo último conocido.
      }
    })().catch(ignorarBloqueo);
    return () => {
      vivo = false;
    };
  }, [api, db, orgId, enLinea, senal]);

  if (!estado || completa(estado)) return null;
  const hechos = PASOS.filter(([clave]) => estado[clave]).length;
  return (
    <Tarjeta className={compacta ? 'guia guia--compacta' : 'guia'} aria-labelledby="guia-titulo">
      <h2 id="guia-titulo" className="mas__subtitulo">
        Pon en marcha tu empresa
      </h2>
      <p className="pagina__apoyo">
        {hechos} de {PASOS.length} pasos listos
      </p>
      {compacta ? (
        <Boton variante="secundario" aria-expanded={abierta} onClick={() => setAbierta((a) => !a)}>
          {abierta ? 'Ocultar pasos' : 'Ver pasos'}
        </Boton>
      ) : null}
      <ol className="guia__pasos" hidden={compacta && !abierta}>
        {PASOS.map(([clave, texto, ruta], i) => (
          <li key={clave}>
            <Link to={ruta} className={`guia__paso ${estado[clave] ? 'guia__paso--hecho' : ''}`}>
              <span className="guia__marca" aria-hidden="true">
                {estado[clave] ? <Icono id="check" tamano={18} /> : i + 1}
              </span>
              <span className="guia__texto">{texto}</span>
              <span className="guia__estado">{estado[clave] ? 'Listo' : 'Pendiente'}</span>
            </Link>
          </li>
        ))}
      </ol>
    </Tarjeta>
  );
}
