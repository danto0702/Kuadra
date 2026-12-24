import { useState } from 'react';
import type { FormEvent } from 'react';
import { useApp } from '../../app/contexto';
import { useEnLinea } from '../../app/useEnLinea';
import { CampoContrasena } from '../../publico/CampoContrasena';
import type { Credenciales } from '../../seguridad/reconexion';
import { Boton, CampoTexto, Hoja } from '../../ui';
import { EntradaPin } from '../EntradaPin';
import { AvisoError, SinSenal } from '../SinSenal';

export function HojaReconectar({
  onCerrar,
  onListo,
}: {
  onCerrar(): void;
  onListo(pinDistinto: boolean): void;
}) {
  const { acceso, reconectarCuenta } = useApp();
  const enLinea = useEnLinea();
  const [clase] = useState(() => acceso.claseCuenta());
  const [pin, setPin] = useState('');
  const [correo, setCorreo] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function probar(credenciales: Credenciales) {
    setOcupado(true);
    setError(null);
    const r = await reconectarCuenta(credenciales);
    if (r.tipo === 'ok') onListo(r.pinDistinto);
    else if (r.tipo === 'error') {
      setError(r.mensaje);
      setPin('');
      setOcupado(false);
    }
  }

  function entrar(e: FormEvent) {
    e.preventDefault();
    if (!correo.trim() || !contrasena) {
      setError('Escribe tu correo y tu contraseña.');
      return;
    }
    void probar({ tipo: 'correo', correo, contrasena });
  }

  return (
    <Hoja titulo="Reconectar tu cuenta" onCerrar={onCerrar}>
      <p className="pagina__apoyo">
        Lo que no se ha enviado sigue guardado en este teléfono y se envía al reconectar.
      </p>
      {enLinea ? null : <SinSenal para="reconectar tu cuenta" />}
      {clase === 'usuario' ? (
        <>
          <p>Si tu administrador te lo cambió, escribe el nuevo.</p>
          <EntradaPin
            valor={pin}
            onCambio={setPin}
            onCompleto={(v) => void probar({ tipo: 'usuario', pin: v })}
            deshabilitado={ocupado || !enLinea}
            etiqueta="PIN de tu cuenta"
          />
          {ocupado ? <p role="status">Conectando…</p> : null}
          <AvisoError texto={error} />
        </>
      ) : (
        <form className="formulario" onSubmit={entrar} noValidate>
          <CampoTexto
            etiqueta="Correo"
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            value={correo}
            onChange={(e) => setCorreo(e.target.value)}
          />
          <CampoContrasena
            etiqueta="Contraseña"
            valor={contrasena}
            onCambio={setContrasena}
            nueva={false}
          />
          <AvisoError texto={error} />
          <div className="hoja__acciones">
            <Boton type="submit" cargando={ocupado} disabled={!enLinea}>
              Conectar
            </Boton>
          </div>
        </form>
      )}
    </Hoja>
  );
}
