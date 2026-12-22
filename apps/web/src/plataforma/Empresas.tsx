import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { FilaEmpresa } from '../datos/plataforma';
import { ETIQUETA_ESTADO } from '../datos/textos';
import type { EstadoSuscripcion } from '../datos/suscripcion';
import { Boton, CampoSelect, CampoTexto, Tarjeta } from '../ui';
import { Cargando, dia, mensajePanel, usePanel } from './comunes';

interface Pagina {
  filas: FilaEmpresa[];
  siguiente: string | null;
}

export function Empresas() {
  const { api, enLinea } = usePanel();
  const [busqueda, setBusqueda] = useState('');
  const [estado, setEstado] = useState('');
  const [filas, setFilas] = useState<FilaEmpresa[] | null>(null);
  const [siguiente, setSiguiente] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(
    async (despues: string | null) => {
      try {
        const p = await api.rpc<Pagina>('plataforma_organizaciones', {
          p_busqueda: busqueda.trim() || null,
          p_estado: estado || null,
          p_limite: 25,
          p_despues: despues,
        });
        setFilas((f) => (despues ? [...(f ?? []), ...p.filas] : p.filas));
        setSiguiente(p.siguiente);
        setError(null);
      } catch (err) {
        setError(mensajePanel(err));
      }
    },
    [api, busqueda, estado],
  );

  useEffect(() => {
    if (!enLinea) return;
    const t = window.setTimeout(() => void cargar(null), 250);
    return () => window.clearTimeout(t);
  }, [cargar, enLinea]);

  return (
    <>
      <h1 className="pagina__titulo">Empresas</h1>
      <div className="panel__filtros">
        <CampoTexto
          etiqueta="Buscar empresa, persona o correo"
          type="search"
          autoComplete="off"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
        />
        <CampoSelect etiqueta="Estado" value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="">Todos</option>
          {(Object.keys(ETIQUETA_ESTADO) as EstadoSuscripcion[]).map((e) => (
            <option key={e} value={e}>
              {ETIQUETA_ESTADO[e]}
            </option>
          ))}
        </CampoSelect>
      </div>
      <Cargando error={error} vacio={!filas} onReintentar={() => void cargar(null)} />
      {filas?.length === 0 ? (
        <p className="pagina__apoyo">No hay empresas con ese filtro.</p>
      ) : null}
      <ul className="panel__lista" aria-label="Lista de empresas">
        {filas?.map((f) => (
          <Tarjeta como="li" key={f.suscripcion.org_id} className="panel__item">
            <div className="panel__item-datos">
              <h2 className="config__nombre">{f.nombre}</h2>
              <p className="pagina__apoyo">
                {f.admin_nombre ?? 'Sin administrador'} · {f.admin_correo ?? 'sin correo'}
              </p>
            </div>
            <p>
              <strong>{ETIQUETA_ESTADO[f.suscripcion.estado]}</strong> · {f.suscripcion.plan.nombre}{' '}
              · hasta {dia(f.suscripcion.vigente_hasta)}
            </p>
            <p className="pagina__apoyo">
              {f.suscripcion.rutas_activas} de {f.suscripcion.rutas_limite} rutas · {f.usuarios}{' '}
              usuarios · actividad {dia(f.ultima_actividad)}
            </p>
            <Link
              to={`/plataforma/empresas/${f.suscripcion.org_id}`}
              className="boton boton--secundario"
              aria-label={`Ver ${f.nombre}`}
            >
              Ver
            </Link>
          </Tarjeta>
        ))}
      </ul>
      {siguiente ? (
        <Boton
          variante="secundario"
          className="config__accion"
          onClick={() => void cargar(siguiente)}
        >
          Cargar más
        </Boton>
      ) : null}
    </>
  );
}
