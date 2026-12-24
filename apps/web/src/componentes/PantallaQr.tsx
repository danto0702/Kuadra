import { Hoja } from '../ui';
import type { OrgConfig } from '../datos/tipos';

/** QR y llaves de pago del negocio, a pantalla completa para que el cliente escanee. */
export function PantallaQr({ config, onCerrar }: { config: OrgConfig; onCerrar(): void }) {
  const llaves = (config.llaves ?? []).filter((l) => l.valor);
  const qr = config.qr_url;
  return (
    <Hoja titulo="QR del negocio" onCerrar={onCerrar} completa>
      {qr ? <img className="qr__imagen" src={qr} alt="Código QR para pagar al negocio" /> : null}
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
      {!qr && llaves.length === 0 ? (
        <p className="banner" role="note">
          El negocio aún no configuró su QR ni sus llaves de pago. Muéstrale al cliente el código
          que ya usan y registra el pago aquí.
        </p>
      ) : null}
    </Hoja>
  );
}
