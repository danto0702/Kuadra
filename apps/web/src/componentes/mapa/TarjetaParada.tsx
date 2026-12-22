import { useState } from 'react';
import { Link } from 'react-router';
import { pesosTxt } from '../../datos/formato';
import { enlaceGoogleMaps, enlaceWaze, estadoPin, TEXTO_PIN } from '../../datos/mapa';
import type { FilaRuta } from '../../datos/ruta';
import { Boton, Hoja, Icono } from '../../ui';

/** Lo que se ve al tocar un pin o el nombre de una parada. */
export function TarjetaParada({
  fila,
  puedeCorregir,
  puedeMarcar,
  onCerrar,
  onMiUbicacion,
  onMarcar,
}: {
  fila: FilaRuta;
  /** Administrador o supervisor: puede cambiar una ubicación existente. */
  puedeCorregir: boolean;
  puedeMarcar: boolean;
  onCerrar(): void;
  onMiUbicacion(): void;
  onMarcar(): void;
}) {
  const [confirmado, setConfirmado] = useState(false);
  const { lat, lng, id, apodo, nombre } = fila.cliente;
  const ubicado = lat !== null && lng !== null;
  const cuota = fila.cuotaACobrar;
  return (
    <Hoja titulo={apodo || nombre} onCerrar={onCerrar}>
      {apodo ? <p className="pagina__apoyo">{nombre}</p> : null}
      <p>
        {TEXTO_PIN[estadoPin(fila)]}
        {cuota ? (
          <>
            {' · '}Cuota <strong className="cifra">{pesosTxt(fila.montoSugerido)}</strong>
          </>
        ) : null}
      </p>
      <div className="hoja__acciones">
        {ubicado ? (
          <>
            <a
              className="boton boton--primario"
              href={enlaceGoogleMaps(lat, lng)}
              target="_blank"
              rel="noopener"
            >
              <Icono id="map" />
              <span>Cómo llegar con Google Maps</span>
            </a>
            <a
              className="boton boton--secundario"
              href={enlaceWaze(lat, lng)}
              target="_blank"
              rel="noopener"
            >
              <Icono id="route" />
              <span>Cómo llegar con Waze</span>
            </a>
          </>
        ) : (
          <p className="pagina__apoyo">Este cliente aún no tiene ubicación.</p>
        )}
        <Link to={`/clientes/${id}`} className="boton boton--secundario">
          <Icono id="user" />
          <span>Abrir ficha</span>
        </Link>
        {ubicado && puedeCorregir && !confirmado ? (
          <Boton variante="fantasma" onClick={() => setConfirmado(true)}>
            Corregir ubicación
          </Boton>
        ) : null}
        {ubicado && confirmado ? (
          <p className="banner" role="alert">
            <Icono id="alert" />
            <span>Vas a reemplazar la ubicación guardada. Elige cómo marcar la nueva.</span>
          </p>
        ) : null}
        {!ubicado || confirmado ? (
          <>
            <Boton variante="secundario" onClick={onMiUbicacion}>
              Usar mi ubicación actual
            </Boton>
            <Boton variante="secundario" disabled={!puedeMarcar} onClick={onMarcar}>
              Marcar en el mapa
            </Boton>
          </>
        ) : null}
      </div>
    </Hoja>
  );
}
