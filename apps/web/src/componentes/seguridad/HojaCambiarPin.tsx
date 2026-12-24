import { useState } from 'react';
import { useApp } from '../../app/contexto';
import { PIN_DEMO } from '../../datos/demo';
import { motivoPinDebil } from '../../seguridad/cuenta';
import { Boton, Hoja } from '../../ui';
import { EntradaPin } from '../EntradaPin';
import { AvisoError } from '../SinSenal';

type Paso = 'actual' | 'nuevo' | 'repite' | 'cuenta' | 'listo';

const ETIQUETAS = {
  actual: 'Tu PIN actual',
  nuevo: 'PIN nuevo',
  repite: 'Repite el PIN nuevo',
  cuenta: 'PIN de tu cuenta',
} as const;

export function HojaCambiarPin({ onCerrar }: { onCerrar(): void }) {
  const { acceso, bloquear, cambiarMiPin, cambiarPerfilDemo } = useApp();
  const [clase] = useState(() => acceso.claseCuenta());
  const [paso, setPaso] = useState<Paso>('actual');
  const [pin, setPin] = useState('');
  const [actual, setActual] = useState('');
  const [nuevo, setNuevo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [final, setFinal] = useState('');
  const [ocupado, setOcupado] = useState(false);

  function ir(siguiente: Paso, mensaje: string | null = null) {
    setPaso(siguiente);
    setPin('');
    setError(mensaje);
  }

  async function cambiar(pinNuevo: string, pinCuenta?: string) {
    setOcupado(true);
    setError(null);
    const r = await cambiarMiPin({ actual, nuevo: pinNuevo, pinCuenta });
    setOcupado(false);
    if (r.tipo === 'ok') {
      setFinal(
        r.aviso ??
          (clase === 'correo'
            ? 'PIN cambiado. Desde ahora este equipo abre con el PIN nuevo.'
            : 'PIN cambiado. Úsalo para abrir este teléfono y para entrar en otros.'),
      );
      // No se deja ningún PIN en memoria de la pantalla.
      setActual('');
      setNuevo('');
      ir('listo');
    } else if (r.tipo === 'pin_cuenta') ir('cuenta', r.mensaje);
    else if (r.tipo === 'sesion') {
      setFinal(
        'Tu cuenta se desconectó y no cambiamos nada. Toca «Reconectar» y después cambia tu PIN.',
      );
      ir('listo');
    } else {
      setActual('');
      setNuevo('');
      ir('actual', r.mensaje);
    }
  }

  async function completo(v: string) {
    if (ocupado) return;
    if (paso === 'actual') {
      setOcupado(true);
      setError(null);
      const r = await acceso.comprobarPinActual(v);
      setOcupado(false);
      if (r === 'bloquear') bloquear();
      else if (r === 'mal') ir('actual', 'Ese no es tu PIN actual.');
      else {
        setActual(v);
        ir('nuevo');
      }
    } else if (paso === 'nuevo') {
      const motivo = motivoPinDebil(v, actual);
      if (motivo) ir('nuevo', motivo);
      else {
        setNuevo(v);
        ir('repite');
      }
    } else if (paso === 'repite') {
      if (v !== nuevo) ir('nuevo', 'Los dos PIN no coinciden. Escribe el nuevo otra vez.');
      else void cambiar(v);
    } else if (paso === 'cuenta') void cambiar(nuevo, v);
  }

  return (
    // Mientras se cambia no se cierra: la persona tiene que ver cómo terminó.
    <Hoja titulo="Cambiar mi PIN" onCerrar={ocupado ? () => undefined : onCerrar}>
      {cambiarPerfilDemo ? (
        <p>
          En la demostración no aplica: entras sin PIN y, si el rol es fijo, el PIN sigue siendo{' '}
          {PIN_DEMO}.
        </p>
      ) : paso === 'listo' ? (
        <>
          <p role="status">{final}</p>
          <div className="hoja__acciones">
            <Boton onClick={onCerrar}>Entendido</Boton>
          </div>
        </>
      ) : (
        <>
          {clase === 'correo' ? (
            <p className="pagina__apoyo">
              Este PIN solo abre este equipo. Tu contraseña no cambia.
            </p>
          ) : (
            <p className="pagina__apoyo">Que solo lo sepas tú: tu administrador no lo ve.</p>
          )}
          <EntradaPin
            key={paso}
            valor={pin}
            onCambio={setPin}
            onCompleto={(v) => void completo(v)}
            deshabilitado={ocupado}
            etiqueta={ETIQUETAS[paso]}
          />
          {ocupado && paso !== 'actual' ? <p role="status">Cambiando tu PIN…</p> : null}
          <AvisoError texto={error} />
        </>
      )}
    </Hoja>
  );
}
