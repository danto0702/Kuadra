import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Boton, CampoTexto, Casilla } from '../ui';
import { activarConCuentaExistente } from './activacion';
import { ErrorRegistro, llamar } from './api';
import { Escribenos, EnlaceNoSirve } from './Avisos';
import { CampoContrasena, errorContrasena } from './CampoContrasena';
import { VERSION_TERMINOS } from './config';
import { Marco } from './Marco';

interface Invitacion {
  empresa: string;
  persona: string;
  correo: string;
  cuenta_existente: boolean;
  cuenta_confirmada: boolean;
}

type Fase =
  | { tipo: 'consultando' }
  | { tipo: 'sin_enlace' }
  | { tipo: 'vencido' }
  | { tipo: 'fallo'; mensaje: string }
  | { tipo: 'formulario'; invitacion: Invitacion }
  | { tipo: 'lista'; correo: string; cuentaExistente: boolean };

const RE_USUARIO = /^[a-z0-9._-]{3,32}$/;

/** Quien termina de activar no debe caer en la demostración que hubiera probado antes. */
function salirDeDemostracion() {
  for (const clave of [
    'kuadra.demo',
    'kuadra.demo.rol',
    'kuadra.demo.fijo',
    'kuadra.demo.ciego',
    'kuadra.demo.vacia',
  ]) {
    localStorage.removeItem(clave);
  }
}

function Formulario({
  token,
  invitacion,
  onLista,
  onVencido,
  onExiste,
}: {
  token: string;
  invitacion: Invitacion;
  onLista: () => void;
  onVencido: () => void;
  onExiste: () => void;
}) {
  const existente = invitacion.cuenta_existente;
  const [persona, setPersona] = useState(invitacion.persona);
  const [usuario, setUsuario] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [acepta, setAcepta] = useState(false);
  const [errores, setErrores] = useState<
    Partial<Record<'persona' | 'usuario' | 'contrasena' | 'acepta', string>>
  >({});
  const [fallo, setFallo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [intentos, setIntentos] = useState(0);
  const formulario = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (intentos > 0) {
      formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [intentos]);

  const limpiar = (campo: keyof typeof errores) =>
    setErrores((e) => ({ ...e, [campo]: undefined }));

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enviando) return;
    const u = usuario.trim().toLowerCase();
    const e: typeof errores = {};
    if (!persona.trim()) e.persona = 'Escribe tu nombre.';
    if (!RE_USUARIO.test(u))
      e.usuario = 'De 3 a 32 caracteres: letras sin tilde, números, punto, guion o guion bajo.';
    const clave = existente
      ? contrasena
        ? undefined
        : 'Escribe tu contraseña.'
      : errorContrasena(contrasena);
    if (clave) e.contrasena = clave;
    if (!acepta) e.acepta = 'Para crear la empresa debes aceptar los términos.';
    setErrores(e);
    setFallo(null);
    if (Object.keys(e).length > 0) return setIntentos((i) => i + 1);

    setEnviando(true);
    try {
      if (existente) {
        await activarConCuentaExistente({
          token,
          correo: invitacion.correo,
          contrasena,
          usuario: u,
          persona: persona.trim(),
        });
      } else {
        await llamar({
          accion: 'activar',
          token,
          contrasena,
          usuario: u,
          persona: persona.trim(),
          version_terminos: VERSION_TERMINOS,
          acepta: true,
        });
      }
      onLista();
    } catch (err) {
      const codigo = err instanceof ErrorRegistro ? err.codigo : '';
      if (codigo === 'enlace_no_valido') return onVencido();
      if (codigo === 'cuenta_existente') {
        setContrasena('');
        return onExiste();
      }
      if (codigo === 'usuario_ocupado') {
        setErrores({ usuario: 'Ese usuario ya está en uso. Elige otro.' });
        setIntentos((i) => i + 1);
      } else {
        setFallo(err instanceof Error ? err.message : 'No pudimos activar la empresa.');
      }
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} noValidate ref={formulario}>
      <h1>Activa {invitacion.empresa}</h1>
      <dl className="dato">
        <dt>Correo de la cuenta</dt>
        <dd>{invitacion.correo}</dd>
      </dl>
      {existente ? (
        <p className="pub-aviso" role="status">
          Este correo ya tiene cuenta PascalIA. Escribe la contraseña de esa cuenta:{' '}
          <strong>tu contraseña no cambia</strong>.
        </p>
      ) : null}
      <CampoTexto
        etiqueta="Tu nombre"
        value={persona}
        onChange={(e) => {
          setPersona(e.target.value);
          limpiar('persona');
        }}
        autoComplete="name"
        maxLength={120}
        error={errores.persona}
      />
      <CampoTexto
        etiqueta="Usuario"
        value={usuario}
        onChange={(e) => {
          setUsuario(e.target.value);
          limpiar('usuario');
        }}
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        maxLength={32}
        ayuda="Te identifica dentro de Kuadra. Sin espacios."
        error={errores.usuario}
      />
      <CampoContrasena
        etiqueta={existente ? 'Contraseña de tu cuenta PascalIA' : 'Crea tu contraseña'}
        valor={contrasena}
        onCambio={(v) => {
          setContrasena(v);
          limpiar('contrasena');
        }}
        nueva={!existente}
        error={errores.contrasena}
      />
      <div>
        <Casilla
          checked={acepta}
          onChange={(e) => {
            setAcepta(e.target.checked);
            limpiar('acepta');
          }}
          aria-invalid={errores.acepta ? true : undefined}
          aria-describedby={errores.acepta ? 'e-acepta' : undefined}
        >
          Acepto los{' '}
          <a href="/terminos/" target="_blank" rel="noopener">
            Términos
          </a>{' '}
          y la{' '}
          <a href="/politica-de-datos/" target="_blank" rel="noopener">
            Política de datos
          </a>
          , incluido el encargo de tratar los datos de los clientes de mi empresa.
        </Casilla>
        {errores.acepta ? (
          <p className="campo__error" id="e-acepta">
            {errores.acepta}
          </p>
        ) : null}
      </div>
      {fallo ? (
        <p className="campo__error" role="alert">
          {fallo}
        </p>
      ) : null}
      <Boton type="submit" cargando={enviando}>
        Crear mi empresa
      </Boton>
    </form>
  );
}

export function PaginaActivar({ token }: { token: string | null }) {
  const [fase, setFase] = useState<Fase>(token ? { tipo: 'consultando' } : { tipo: 'sin_enlace' });
  const [vuelta, setVuelta] = useState(0);

  useEffect(() => {
    if (!token) return;
    let vivo = true;
    llamar({ accion: 'consultar', token }).then(
      (r) => {
        if (vivo) setFase({ tipo: 'formulario', invitacion: r as unknown as Invitacion });
      },
      (e: unknown) => {
        if (!vivo) return;
        setFase(
          e instanceof ErrorRegistro && e.estado === 410
            ? { tipo: 'vencido' }
            : { tipo: 'fallo', mensaje: e instanceof Error ? e.message : 'Algo falló.' },
        );
      },
    );
    return () => {
      vivo = false;
    };
  }, [token, vuelta]);

  const inv = fase.tipo === 'formulario' ? fase.invitacion : null;

  return (
    <Marco
      titulo="Activa tu empresa · Kuadra de PascalIA"
      descripcion="Crea tu acceso y activa la prueba de Kuadra."
      noIndexar
    >
      <div className="pub-caja">
        {fase.tipo === 'consultando' ? (
          <>
            <h1>Activa tu empresa</h1>
            <p role="status">Revisando tu enlace…</p>
          </>
        ) : fase.tipo === 'sin_enlace' || fase.tipo === 'vencido' ? (
          <div role="alert">
            <EnlaceNoSirve incompleto={fase.tipo === 'sin_enlace'} />
          </div>
        ) : fase.tipo === 'fallo' ? (
          <>
            <h1>No pudimos revisar tu enlace</h1>
            <p role="alert">{fase.mensaje}</p>
            <Boton
              icono="sync"
              onClick={() => {
                setFase({ tipo: 'consultando' });
                setVuelta((v) => v + 1);
              }}
            >
              Reintentar
            </Boton>
          </>
        ) : fase.tipo === 'lista' ? (
          <div role="status">
            <h1>Tu empresa quedó activa</h1>
            <p>
              La prueba de 14 días empezó hoy. Entra con tu correo <strong>{fase.correo}</strong> y{' '}
              {fase.cuentaExistente ? 'la contraseña de tu cuenta PascalIA' : 'tu contraseña'}; allí
              encontrarás la guía de inicio.
            </p>
            <a className="boton boton--primario" href="/?correo=1" onClick={salirDeDemostracion}>
              Entrar con mi correo
            </a>
          </div>
        ) : inv && inv.cuenta_existente && !inv.cuenta_confirmada ? (
          <div role="alert">
            <h1>Falta un paso con tu cuenta</h1>
            <p>
              El correo <strong>{inv.correo}</strong> ya tiene una cuenta PascalIA sin confirmar.
              Escríbenos para ayudarte a activar tu empresa.
            </p>
            <Escribenos mensaje="Hola, mi correo ya tiene cuenta y necesito activar Kuadra." />
          </div>
        ) : inv && token ? (
          <Formulario
            token={token}
            invitacion={inv}
            onVencido={() => setFase({ tipo: 'vencido' })}
            onExiste={() =>
              setFase({
                tipo: 'formulario',
                invitacion: { ...inv, cuenta_existente: true, cuenta_confirmada: true },
              })
            }
            onLista={() =>
              setFase({ tipo: 'lista', correo: inv.correo, cuentaExistente: inv.cuenta_existente })
            }
          />
        ) : null}
      </div>
    </Marco>
  );
}
