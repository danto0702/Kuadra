import { useState } from 'react';
import type { FormEvent } from 'react';
import { Boton } from '../ui';
import { ErrorRegistro, llamar } from './api';
import { Escribenos, EnlaceNoSirve } from './Avisos';
import { CampoContrasena, errorContrasena } from './CampoContrasena';
import { Marco } from './Marco';

export function PaginaClave({ token }: { token: string | null }) {
  const [contrasena, setContrasena] = useState('');
  const [error, setError] = useState<string>();
  const [fallo, setFallo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [estado, setEstado] = useState<'formulario' | 'vencido' | 'lista' | 'lista_sin_cerrar'>(
    'formulario',
  );

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enviando || !token) return;
    const e = errorContrasena(contrasena);
    setError(e);
    setFallo(null);
    if (e) return;
    setEnviando(true);
    try {
      const r = await llamar({ accion: 'cambiar_clave', token, contrasena });
      setContrasena('');
      setEstado(r.sesiones_cerradas === false ? 'lista_sin_cerrar' : 'lista');
    } catch (err) {
      if (err instanceof ErrorRegistro && err.estado === 410) setEstado('vencido');
      else setFallo(err instanceof Error ? err.message : 'No pudimos cambiar la contraseña.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Marco
      titulo="Cambia tu contraseña · Kuadra de PascalIA"
      descripcion="Crea una contraseña nueva para tu cuenta de Kuadra."
      noIndexar
    >
      <div className="pub-caja">
        {!token || estado === 'vencido' ? (
          <div role="alert">
            <EnlaceNoSirve incompleto={!token} />
          </div>
        ) : estado === 'formulario' ? (
          <form onSubmit={(e) => void enviar(e)} noValidate>
            <h1>Crea una contraseña nueva</h1>
            <CampoContrasena
              etiqueta="Contraseña nueva"
              valor={contrasena}
              onCambio={(v) => {
                setContrasena(v);
                setError(undefined);
              }}
              nueva
              error={error}
            />
            {fallo ? (
              <p className="campo__error" role="alert">
                {fallo}
              </p>
            ) : null}
            <Boton type="submit" cargando={enviando}>
              Cambiar contraseña
            </Boton>
          </form>
        ) : (
          <div role="status">
            <h1>Contraseña cambiada</h1>
            {estado === 'lista' ? (
              <p>Cerramos las demás sesiones. Entra con tu correo y la contraseña nueva.</p>
            ) : (
              <>
                <p>No pudimos cerrar las sesiones abiertas en otros equipos.</p>
                <Escribenos mensaje="Hola, cambié mi contraseña de Kuadra y quiero cerrar las otras sesiones." />
              </>
            )}
            <a className="boton boton--primario" href="/?correo=1">
              Entrar con mi correo
            </a>
          </div>
        )}
      </div>
    </Marco>
  );
}
