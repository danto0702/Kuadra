import { Link } from 'react-router';
import { useApp, useOrg } from '../app/contexto';
import { analizarQr, datosPago, titularQr } from '../datos/qrPago';
import type { OrgConfig } from '../datos/tipos';
import { Hoja } from '../ui';
import { QrDibujado } from './QrDibujado';

/** QR y llaves de pago del negocio, a pantalla completa para que el cliente escanee. */
export function PantallaQr({ config, onCerrar }: { config: OrgConfig; onCerrar(): void }) {
  const { contexto } = useApp();
  const org = useOrg();
  const negocio = org?.nombre ?? contexto?.org_nombre;
  const { qr_contenido: contenido, qr_url: url, llaves } = datosPago(config);
  const titular = contenido ? titularQr(analizarQr(contenido)) : null;
  const imagen = url ? (
    <img className="qr__imagen" src={url} alt="Código QR para pagar al negocio" />
  ) : undefined;
  const vacio = !contenido && !url && llaves.length === 0;
  return (
    <Hoja titulo="QR del negocio" onCerrar={onCerrar} completa>
      {negocio && !vacio ? <p className="qr__negocio">{negocio}</p> : null}
      {titular ? <p className="qr__titular">{titular}</p> : null}
      {contenido ? <QrDibujado texto={contenido} respaldo={imagen} /> : imagen}
      {llaves.length > 0 ? (
        <ul className="qr__llaves">
          {llaves.map((l) => (
            <li key={`${l.tipo}-${l.valor}`}>
              <span className="qr__tipo">{l.tipo}</span>
              <span className="qr__valor">{l.valor}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {vacio ? (
        <>
          <p className="banner" role="note">
            El negocio aún no configuró su QR ni sus llaves de pago. Muéstrale al cliente el código
            que ya usan y registra el pago aquí.
          </p>
          {contexto?.rol === 'admin' ? (
            <Link to="/configuracion/pagos" className="boton boton--primario" onClick={onCerrar}>
              Agregarlos ahora
            </Link>
          ) : (
            <p>Tu administrador los agrega en Configuración, «QR y llaves».</p>
          )}
        </>
      ) : null}
    </Hoja>
  );
}
