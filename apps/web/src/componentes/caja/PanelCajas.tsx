import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useApp } from '../../app/contexto';
import { aEntero, fechaCorta, pesosTxt } from '../../datos/formato';
import type { FilaPanel, PanelCajas as Panel } from '../../datos/tipos';
import { Boton, CampoTexto, Icono, Tarjeta } from '../../ui';
import { Cuentas } from './Cuentas';
import { DetalleCaja } from './DetalleCaja';
import { Diferencia, mensajeError } from './comunes';
import { useSuscripcion } from '../../app/useSuscripcion';

const ESTADOS = { abierta: 'Abierta', precerrada: 'En precierre', cerrada: 'Cerrada' };

/** Panel del día para administrador y supervisor: todas sus rutas. Necesita conexión. */
export function PanelCajas({ onMiCaja }: { onMiCaja?: () => void }) {
  const { api, contexto, sync } = useApp();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sesion, setSesion] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const cargar = useCallback(async () => {
    try {
      setPanel((await api.rpc('panel_cajas', { p_org_id: contexto?.org_id })) as Panel);
      setError(null);
    } catch (err) {
      setError(mensajeError(err, 'No pudimos cargar las cajas.'));
    }
  }, [api, contexto]);

  useEffect(() => {
    void cargar();
  }, [cargar, version]);

  if (sesion) {
    return (
      <DetalleCaja
        sesionId={sesion}
        onVolver={() => {
          setSesion(null);
          setVersion((v) => v + 1);
        }}
      />
    );
  }

  const sinAbrir = panel?.rutas.filter((r) => !r.sesion_id && r.cobrador) ?? [];
  return (
    <>
      <div className="ruta__cabeza">
        <h1 className="pagina__titulo">Caja</h1>
        <div className="ficha__acciones">
          {onMiCaja ? (
            <Boton variante="secundario" onClick={onMiCaja}>
              Mi caja de cobro
            </Boton>
          ) : null}
          <Boton variante="secundario" icono="sync" onClick={() => setVersion((v) => v + 1)}>
            Actualizar
          </Boton>
        </div>
      </div>
      {error ? (
        <p className="banner" role="alert">
          <Icono id="alert" />
          <span>{error}</span>
        </p>
      ) : null}
      {!panel && !error ? <p className="pagina__apoyo">Cargando cajas…</p> : null}
      {panel ? (
        <>
          <p className="pagina__apoyo">Jornada del {fechaCorta(panel.fecha)}</p>
          {sinAbrir.length > 0 ? (
            <AbrirCajas
              rutas={sinAbrir}
              onAbiertas={() => {
                setVersion((v) => v + 1);
                // Este teléfono necesita la caja nueva para poder cobrar.
                void sync.descargarFresca();
              }}
            />
          ) : null}
          {panel.rutas.length === 0 ? (
            <p className="pagina__apoyo">Aún no hay rutas. Créalas en Configuración.</p>
          ) : null}
          {panel.rutas.some((r) => !r.cobrador) ? (
            <p className="pagina__apoyo">
              Las rutas sin cobrador no abren caja. Asígnalo en Configuración.
            </p>
          ) : null}
          <ul className="panel-cajas" aria-label="Cajas por ruta" data-tour="caja-panel">
            {panel.rutas.map((r) => (
              <FilaCaja key={r.ruta_id} fila={r} onVer={setSesion} />
            ))}
          </ul>
          <Cuentas version={version} />
        </>
      ) : null}
    </>
  );
}

function FilaCaja({ fila: r, onVer }: { fila: FilaPanel; onVer(sesion: string): void }) {
  const dato = (etiqueta: string, valor: number | null) => (
    <div>
      <dt>{etiqueta}</dt>
      <dd className="cifra">{valor === null ? '—' : pesosTxt(valor)}</dd>
    </div>
  );
  return (
    <li className="tarjeta panel-cajas__ruta">
      <div className="panel-cajas__cabeza">
        <h2 className="mas__subtitulo">{r.ruta_nombre}</h2>
        <span className={`estado-caja estado-caja--${r.estado ?? 'sin-abrir'}`}>
          {r.estado ? ESTADOS[r.estado] : 'Sin abrir'}
        </span>
      </div>
      <p className="pagina__apoyo">{r.cobrador?.nombre ?? 'Sin cobrador'}</p>
      {r.sesion_id ? (
        <>
          <dl className="panel-cajas__cifras">
            {dato('Esperado', r.esperado)}
            {dato(r.estado === 'cerrada' ? 'Recibido' : 'Declarado', r.contado ?? r.declarado)}
          </dl>
          {r.diferencia !== null ? (
            <p>
              <Diferencia valor={r.diferencia} />
            </p>
          ) : null}
          {r.gastos_pendientes > 0 ? (
            <p className="panel-cajas__pendiente">Gastos por aprobar: {r.gastos_pendientes}</p>
          ) : null}
          {r.entregas_pendientes > 0 ? (
            <p className="panel-cajas__pendiente">
              Entregas por confirmar: {r.entregas_pendientes}
            </p>
          ) : null}
          {r.digitales_por_verificar > 0 ? (
            <p className="pagina__apoyo">Digitales por verificar: {r.digitales_por_verificar}</p>
          ) : null}
          <Boton
            variante="secundario"
            onClick={() => onVer(r.sesion_id!)}
            aria-label={`Ver caja de ${r.ruta_nombre}`}
          >
            Ver caja
          </Boton>
        </>
      ) : null}
      {r.anteriores_abiertas.map((a) => (
        <Boton key={a.sesion_id} variante="peligro" onClick={() => onVer(a.sesion_id)}>
          Sin cerrar: {fechaCorta(a.fecha)}
        </Boton>
      ))}
    </li>
  );
}

function AbrirCajas({ rutas, onAbiertas }: { rutas: FilaPanel[]; onAbiertas(): void }) {
  const { soloLectura } = useSuscripcion();
  const { api, contexto } = useApp();
  const [bases, setBases] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [abriendo, setAbriendo] = useState(false);

  async function abrir(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setAbriendo(true);
    try {
      await api.rpc('abrir_cajas_del_dia', {
        p_org_id: contexto?.org_id,
        p_bases: rutas.map((r) => ({ ruta_id: r.ruta_id, base: aEntero(bases[r.ruta_id] ?? '') })),
      });
      onAbiertas();
    } catch (err) {
      setError(mensajeError(err, 'No pudimos abrir las cajas.'));
    } finally {
      setAbriendo(false);
    }
  }

  return (
    <Tarjeta className="ficha__bloque" aria-labelledby="abrir-titulo" data-tour="caja-abrir">
      <h2 id="abrir-titulo" className="mas__subtitulo">
        Abrir cajas del día
      </h2>
      <form className="formulario" onSubmit={(e) => void abrir(e)} noValidate>
        {rutas.map((r) => (
          <CampoTexto
            key={r.ruta_id}
            etiqueta={`Base de ${r.ruta_nombre}`}
            inputMode="numeric"
            autoComplete="off"
            placeholder="0"
            value={bases[r.ruta_id] ?? ''}
            onChange={(e) =>
              setBases((b) => ({ ...b, [r.ruta_id]: e.target.value.replace(/\D/g, '') }))
            }
            ayuda={bases[r.ruta_id] ? pesosTxt(aEntero(bases[r.ruta_id]!)) : undefined}
          />
        ))}
        {error ? (
          <p className="campo__error" role="alert">
            {error}
          </p>
        ) : null}
        <Boton type="submit" cargando={abriendo} disabled={soloLectura}>
          {rutas.length === 1 ? 'Abrir 1 caja' : `Abrir ${rutas.length} cajas`}
        </Boton>
      </form>
    </Tarjeta>
  );
}
