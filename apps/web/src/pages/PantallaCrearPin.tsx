import { useState } from 'react';
import { EntradaPin } from '../componentes/EntradaPin';
import { useApp } from '../app/contexto';
import { Boton } from '../ui';
import { Marca } from './PantallaAcceso';

/** Tras entrar con correo: PIN local de 6 dígitos solo para desbloquear este dispositivo. */
export function PantallaCrearPin() {
  const { crearPin, cancelarPin } = useApp();
  const [primero, setPrimero] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function completar(v: string) {
    setError(null);
    if (primero === null) {
      setPrimero(v);
      setPin('');
      return;
    }
    if (v !== primero) {
      setError('Los PIN no coinciden. Empecemos de nuevo.');
      setPrimero(null);
      setPin('');
      return;
    }
    setOcupado(true);
    try {
      await crearPin(v);
    } catch {
      setError('No pudimos guardar tu PIN. Inténtalo de nuevo.');
      setPrimero(null);
      setPin('');
      setOcupado(false);
    }
  }

  return (
    <main className="acceso" id="contenido" tabIndex={-1}>
      <div className="acceso__tarjeta">
        <Marca />
        <h1 className="acceso__titulo">Crea tu PIN de este dispositivo</h1>
        <p className="pagina__apoyo">
          Sirve solo para desbloquear Kuadra aquí. No cambia tu contraseña.
        </p>
        <EntradaPin
          key={primero === null ? 'uno' : 'dos'}
          valor={pin}
          onCambio={setPin}
          onCompleto={(v) => void completar(v)}
          deshabilitado={ocupado}
          etiqueta={primero === null ? 'PIN nuevo de 6 dígitos' : 'Repite el PIN'}
        />
        {error ? (
          <p className="campo__error" role="alert">
            {error}
          </p>
        ) : null}
        <Boton variante="fantasma" onClick={() => void cancelarPin()} disabled={ocupado}>
          Cancelar
        </Boton>
      </div>
    </main>
  );
}
