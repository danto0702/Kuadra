import { useState } from 'react';
import { AvisoError } from '../componentes/SinSenal';
import type { Solicitud } from '../datos/plataforma';
import { plural } from '../datos/suscripcion';
import { Boton, CampoSelect, Tarjeta } from '../ui';
import { Cargando, dia, HojaAccion, mensajePanel, useConsulta, usePanel } from './comunes';
import { HojaEnlace } from './HojaEnlace';
import type { EnlaceListo } from './HojaEnlace';

const ESTADOS: Record<Solicitud['estado'], string> = {
  nueva: 'Nueva',
  enlace_enviado: 'Enlace generado',
  activada: 'Activada',
  descartada: 'Descartada',
};

export function Solicitudes() {
  const { api, enLinea } = usePanel();
  const [estado, setEstado] = useState('nueva');
  const { datos, error, cargar } = useConsulta<Solicitud[]>('plataforma_solicitudes', {
    p_estado: estado || null,
  });
  const [enlace, setEnlace] = useState<EnlaceListo | null>(null);
  const [descartando, setDescartando] = useState<Solicitud | null>(null);
  const [errorEnlace, setErrorEnlace] = useState<string | null>(null);
  const [generando, setGenerando] = useState<string | null>(null);

  async function generar(s: Solicitud) {
    setGenerando(s.id);
    setErrorEnlace(null);
    try {
      const e = await api.enlace({ accion: 'enlace', solicitud_id: s.id });
      setEnlace({
        ...e,
        accion: 'enlace',
        persona: s.persona,
        empresa: s.empresa,
        telefono: s.telefono,
      });
    } catch (err) {
      setErrorEnlace(mensajePanel(err));
    } finally {
      setGenerando(null);
    }
  }

  return (
    <>
      <h1 className="pagina__titulo">Solicitudes</h1>
      <div className="panel__filtros">
        <CampoSelect etiqueta="Estado" value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="nueva">Nuevas</option>
          <option value="enlace_enviado">Con enlace</option>
          <option value="activada">Activadas</option>
          <option value="descartada">Descartadas</option>
          <option value="">Todas</option>
        </CampoSelect>
      </div>
      <Cargando error={error} vacio={!datos} onReintentar={() => void cargar()} />
      <AvisoError texto={errorEnlace} />
      {datos?.length === 0 ? <p className="pagina__apoyo">No hay solicitudes aquí.</p> : null}
      <ul className="panel__lista" aria-label="Lista de solicitudes">
        {datos?.map((s) => (
          <Tarjeta como="li" key={s.id} className="panel__item">
            <div className="panel__item-datos">
              <h2 className="config__nombre">{s.empresa}</h2>
              <p>
                {s.persona} · {s.correo} · {s.telefono}
              </p>
              <p className="pagina__apoyo">
                {dia(s.creada_en)} · {ESTADOS[s.estado]}
                {s.rutas_estimadas ? ` · cerca de ${plural(s.rutas_estimadas, 'ruta')}` : ''}
                {s.plan_interes ? ` · plan ${s.plan_interes}` : ''}
                {s.motivo ? ` · ${s.motivo}` : ''}
              </p>
              {s.cuenta === 'confirmada' ? (
                <p className="nota">
                  Ese correo ya tiene cuenta: la persona entra con su contraseña actual, que no se
                  cambia.
                </p>
              ) : s.cuenta === 'sin_confirmar' ? (
                <p className="nota">
                  Hay una cuenta sin confirmar con ese correo: no podrá activar hasta que la
                  confirme. Revisa antes de enviar el enlace.
                </p>
              ) : null}
            </div>
            {s.estado === 'nueva' || s.estado === 'enlace_enviado' ? (
              <div className="ficha__acciones">
                <Boton
                  disabled={!enLinea}
                  cargando={generando === s.id}
                  onClick={() => void generar(s)}
                  aria-label={`Generar enlace para ${s.empresa}`}
                >
                  {s.estado === 'nueva' ? 'Generar enlace' : 'Generar otro enlace'}
                </Boton>
                <Boton
                  variante="secundario"
                  disabled={!enLinea}
                  onClick={() => setDescartando(s)}
                  aria-label={`Descartar ${s.empresa}`}
                >
                  Descartar
                </Boton>
              </div>
            ) : null}
          </Tarjeta>
        ))}
      </ul>
      {enlace ? (
        <HojaEnlace
          enlace={enlace}
          onCerrar={() => {
            setEnlace(null);
            void cargar();
          }}
        />
      ) : null}
      {descartando ? (
        <HojaAccion
          titulo={`Descartar ${descartando.empresa}`}
          accion="Descartar solicitud"
          motivo
          peligro
          onCerrar={() => setDescartando(null)}
          onConfirmar={async (motivo) => {
            await api.rpc('plataforma_descartar_solicitud', {
              p_id: descartando.id,
              p_motivo: motivo,
            });
            await cargar();
          }}
        />
      ) : null}
    </>
  );
}
