import { useState } from 'react';
import type { FormEvent } from 'react';
import { EntradaPin, LARGO_PIN } from '../componentes/EntradaPin';
import { activarDemo, desactivarDemo } from '../app/entorno';
import { mensajeAcceso, useApp } from '../app/contexto';
import { PERFILES } from '../app/perfiles';
import type { PerfilElegible } from '../app/perfiles';
import { NavLegal } from '../componentes/NavLegal';
import { ErrorApi } from '../datos/api';
import { Boton, Casilla, CampoTexto, Icono } from '../ui';

export const ENLACES_LEGALES = {
  terminos: '/terminos/',
  datos: '/politica-de-datos/',
};

export function Marca() {
  return (
    <div className="marca marca--acceso">
      <img src="/flower.svg" alt="" width={40} height={40} />
      <span className="marca__nombre">Kuadra</span>
    </div>
  );
}

export function PantallaAcceso({
  perfil,
  onCambiarPerfil,
}: {
  /** Perfil elegido en la bienvenida; en la demostración no hay. */
  perfil?: PerfilElegible;
  onCambiarPerfil?(): void;
} = {}) {
  const { iniciarSesion, iniciarSesionCorreo, entrarDemo, aviso, demo } = useApp();
  // El dueño entra con correo; los demás, con usuario y PIN.
  const [conCorreo, setConCorreo] = useState(() =>
    perfil ? perfil === 'admin' : new URLSearchParams(window.location.search).get('correo') === '1',
  );
  const [correo, setCorreo] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [usuario, setUsuario] = useState('');
  const [pin, setPin] = useState('');
  const [terminos, setTerminos] = useState(false);
  const [mayor, setMayor] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codigo, setCodigo] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  const usuarioValido = /^[a-z0-9._-]{3,32}$/.test(usuario.trim().toLowerCase());
  const credenciales = conCorreo
    ? /^\S+@\S+\.\S+$/.test(correo.trim()) && contrasena.length > 0
    : usuarioValido && pin.length === LARGO_PIN;
  const listo = credenciales && terminos && mayor;

  async function enviar(e?: FormEvent) {
    e?.preventDefault();
    if (!listo || cargando) return;
    setCargando(true);
    setError(null);
    setCodigo(null);
    try {
      if (conCorreo) await iniciarSesionCorreo(correo, contrasena);
      else await iniciarSesion(usuario, pin, true);
    } catch (err) {
      setCodigo(err instanceof ErrorApi ? (err.codigo ?? null) : null);
      setError(
        demo
          ? `${mensajeAcceso(err, conCorreo)} Estás en la demostración: para entrar a tu cuenta, toca «Salir de la demostración».`
          : mensajeAcceso(err, conCorreo),
      );
      setPin('');
      setContrasena('');
    } finally {
      setCargando(false);
    }
  }

  async function probarDemo() {
    if (!demo) {
      activarDemo();
      window.location.assign('/?demo=1');
      return;
    }
    setCargando(true);
    setError(null);
    try {
      await entrarDemo();
    } catch (err) {
      setError(mensajeAcceso(err));
    } finally {
      setCargando(false);
    }
  }

  function salirDemo() {
    desactivarDemo();
    window.location.assign('/');
  }

  return (
    <main className="acceso" id="contenido" tabIndex={-1}>
      <div className="acceso__tarjeta">
        <Marca />
        <h1 className="acceso__titulo">{perfil ? PERFILES[perfil].titulo : 'Entra a tu ruta'}</h1>
        {perfil ? (
          <div className="acceso__perfil">
            <p>
              Entras como <strong>{PERFILES[perfil].nombre}</strong> ·
            </p>
            <button type="button" className="acceso__alterno" onClick={onCambiarPerfil}>
              Cambiar perfil
            </button>
          </div>
        ) : null}
        {perfil === 'admin' ? (
          <p className="pagina__apoyo">
            Si te crearon dentro de la empresa con usuario y PIN, toca «Entrar con usuario y PIN».
          </p>
        ) : null}
        {demo ? (
          <p className="banner" role="note">
            <Icono id="alert" />
            <span>
              Modo demostración con datos ficticios. Usuario <strong>demo</strong>, PIN{' '}
              <strong>123456</strong>.
            </span>
          </p>
        ) : null}
        {aviso ? (
          <p className="banner" role="alert">
            <Icono id="alert" />
            <span>{aviso}</span>
          </p>
        ) : null}
        <form className="acceso__form" onSubmit={(e) => void enviar(e)} noValidate>
          {conCorreo ? (
            <>
              <CampoTexto
                etiqueta="Correo"
                type="email"
                value={correo}
                onChange={(e) => setCorreo(e.target.value)}
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                ayuda="Para dueños y administradores."
              />
              <CampoTexto
                etiqueta="Contraseña"
                type="password"
                value={contrasena}
                onChange={(e) => setContrasena(e.target.value)}
                autoComplete="current-password"
              />
            </>
          ) : (
            <>
              <CampoTexto
                etiqueta="Usuario"
                value={usuario}
                onChange={(e) => setUsuario(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                ayuda={
                  perfil
                    ? 'El que te dio tu administrador, sin espacios.'
                    : 'El que te dio tu supervisor, sin espacios.'
                }
              />
              <EntradaPin
                valor={pin}
                onCambio={setPin}
                etiqueta="PIN de 6 dígitos"
                deshabilitado={cargando}
                onEnter={() => void enviar()}
              />
            </>
          )}
          <fieldset className="acceso__legales">
            <legend className="solo-lectores">Aceptaciones</legend>
            <Casilla checked={terminos} onChange={(e) => setTerminos(e.target.checked)}>
              Acepto los{' '}
              <a href={ENLACES_LEGALES.terminos} target="_blank" rel="noopener">
                Términos de uso
              </a>{' '}
              y la{' '}
              <a href={ENLACES_LEGALES.datos} target="_blank" rel="noopener">
                Política de datos
              </a>
              .
            </Casilla>
            <Casilla checked={mayor} onChange={(e) => setMayor(e.target.checked)}>
              Soy mayor de 18 años.
            </Casilla>
          </fieldset>
          {error ? (
            <p className="campo__error" role="alert">
              {error}
            </p>
          ) : null}
          {codigo === 'sin_organizacion' ? (
            <a className="acceso__planes" href="/planes">
              Pide tu prueba de 14 días
            </a>
          ) : null}
          {codigo === 'solo_plataforma' ? (
            <a className="boton boton--secundario" href="/plataforma">
              Ir al panel de plataforma
            </a>
          ) : null}
          <Boton type="submit" cargando={cargando} disabled={!listo}>
            Entrar
          </Boton>
        </form>
        <button
          type="button"
          className="acceso__alterno"
          onClick={() => {
            setConCorreo((v) => !v);
            setError(null);
            setCodigo(null);
          }}
        >
          {conCorreo ? 'Entrar con usuario y PIN' : 'Entrar con correo'}
        </button>
        {demo ? (
          <div className="acceso__demo">
            <Boton variante="secundario" onClick={() => void probarDemo()} disabled={cargando}>
              Entrar a la demostración
            </Boton>
            <Boton variante="fantasma" onClick={salirDemo}>
              Salir de la demostración
            </Boton>
          </div>
        ) : (
          <Boton variante="secundario" onClick={() => void probarDemo()} disabled={cargando}>
            Probar con datos de demostración
          </Boton>
        )}
        <details className="acceso__ayuda">
          <summary>¿Olvidaste tu contraseña?</summary>
          <p>
            Si entras con usuario y PIN, pide a tu administrador que te asigne uno nuevo. Si eres
            administrador y entras con correo, escríbenos por{' '}
            <a href="https://wa.me/573123885012">WhatsApp +57 312 388 5012</a> o a{' '}
            <a href="mailto:contacto@pascalia.lat">contacto@pascalia.lat</a>.
          </p>
        </details>
        <a className="acceso__planes" href="/planes">
          Conoce los planes o pide tu prueba
        </a>
        <NavLegal />
      </div>
    </main>
  );
}
