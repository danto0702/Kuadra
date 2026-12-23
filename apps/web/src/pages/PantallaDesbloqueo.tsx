import { useEffect, useState } from 'react';
import { EntradaPin } from '../componentes/EntradaPin';
import { useApp } from '../app/contexto';
import { PIN_DEMO } from '../datos/demo';
import { ErrorPinConIntentos } from '../seguridad/acceso';
import { soportaBiometria } from '../seguridad/biometria';
import { Boton, Hoja } from '../ui';
import { Marca } from './PantallaAcceso';

export function PantallaDesbloqueo({ onCambiarPerfil }: { onCambiarPerfil?(): void } = {}) {
  const {
    perfil,
    desbloquear,
    desbloquearConBiometria,
    acceso,
    cerrarYBorrar,
    demo,
    cambiarPerfilDemo,
  } = useApp();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [bio, setBio] = useState(false);
  const [confirmar, setConfirmar] = useState(false);

  useEffect(() => {
    let vivo = true;
    void (async () => {
      const puede = (await soportaBiometria()) && (await acceso.tieneBiometria());
      if (vivo) setBio(puede);
    })();
    return () => {
      vivo = false;
    };
  }, [acceso]);

  async function probar(v: string) {
    setOcupado(true);
    setError(null);
    try {
      await desbloquear(v);
    } catch (err) {
      setError(
        err instanceof ErrorPinConIntentos
          ? err.message
          : err instanceof Error
            ? err.message
            : 'No pudimos desbloquear. Inténtalo de nuevo.',
      );
      setPin('');
      setOcupado(false);
    }
  }

  async function conBiometria() {
    setOcupado(true);
    setError(null);
    try {
      if (!(await desbloquearConBiometria())) {
        setError('No pudimos usar tu huella o rostro. Usa tu PIN.');
        setOcupado(false);
      }
    } catch {
      setError('No pudimos usar tu huella o rostro. Usa tu PIN.');
      setOcupado(false);
    }
  }

  return (
    <main className="acceso" id="contenido" tabIndex={-1}>
      <div className="acceso__tarjeta">
        <Marca />
        <h1 className="acceso__titulo">Hola, {perfil?.nombre ?? 'de nuevo'}</h1>
        <p className="pagina__apoyo">Escribe tu PIN para seguir. Funciona sin conexión.</p>
        {demo ? (
          <p className="banner" role="note">
            <span>
              Es la demostración: el PIN es <strong>{PIN_DEMO}</strong>.
            </span>
          </p>
        ) : null}
        <EntradaPin
          valor={pin}
          onCambio={setPin}
          onCompleto={(v) => void probar(v)}
          deshabilitado={ocupado}
          etiqueta="Tu PIN"
        />
        {error ? (
          <p className="campo__error" role="alert">
            {error}
          </p>
        ) : null}
        {bio ? (
          <Boton
            variante="secundario"
            icono="lock"
            onClick={() => void conBiometria()}
            disabled={ocupado}
          >
            Usar huella o rostro
          </Boton>
        ) : null}
        {!demo && onCambiarPerfil ? (
          <Boton variante="secundario" onClick={onCambiarPerfil}>
            Cambiar perfil
          </Boton>
        ) : null}
        {cambiarPerfilDemo ? (
          <Boton variante="secundario" onClick={() => void cambiarPerfilDemo()}>
            Elegir otro perfil o salir
          </Boton>
        ) : null}
        <Boton variante="fantasma" onClick={() => setConfirmar(true)}>
          Cerrar sesión y borrar datos de este teléfono
        </Boton>
      </div>
      {confirmar ? (
        <Hoja titulo="¿Borrar los datos de este teléfono?" onCerrar={() => setConfirmar(false)}>
          <p>
            Saldrás de tu cuenta y borraremos lo guardado aquí. Lo que no se haya enviado se
            perderá.
          </p>
          <div className="hoja__acciones">
            <Boton variante="peligro" onClick={() => void cerrarYBorrar()}>
              Sí, borrar
            </Boton>
            <Boton variante="secundario" onClick={() => setConfirmar(false)}>
              Cancelar
            </Boton>
          </div>
        </Hoja>
      ) : null}
    </main>
  );
}
