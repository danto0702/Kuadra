import { useState } from 'react';
import { useReconectar } from '../../app/contexto';
import { Boton, Icono } from '../../ui';
import { HojaReconectar } from './HojaReconectar';

export const AVISO_PIN_DISTINTO =
  'Listo, tu cuenta está conectada. Este teléfono sigue abriendo con tu PIN anterior. Puedes unificarlos en Más → «Cambiar mi PIN».';

/** Aviso fijo cuando la sesión con el servidor murió: los datos siguen aquí. */
export function AvisoReconectar() {
  const falta = useReconectar();
  const [abierta, setAbierta] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  return (
    <>
      {falta ? (
        <div className="aviso-plan" role="status" data-testid="aviso-reconectar">
          <Icono id="alert" />
          <div className="aviso-plan__texto">
            <p>Vuelve a conectar tu cuenta para enviar tus registros</p>
          </div>
          <Boton variante="secundario" onClick={() => setAbierta(true)}>
            Reconectar
          </Boton>
        </div>
      ) : null}
      {aviso && !falta ? (
        <div className="aviso-plan" role="status">
          <Icono id="alert" />
          <div className="aviso-plan__texto">
            <p>{aviso}</p>
          </div>
          <Boton variante="fantasma" onClick={() => setAviso(null)}>
            Entendido
          </Boton>
        </div>
      ) : null}
      {abierta && falta ? (
        <HojaReconectar
          onCerrar={() => setAbierta(false)}
          onListo={(pinDistinto) => {
            setAbierta(false);
            setAviso(pinDistinto ? AVISO_PIN_DISTINTO : null);
          }}
        />
      ) : null}
    </>
  );
}
