import { useContext, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { NavLink } from 'react-router';
import { Boton, Hoja, Icono, Tarjeta } from '../ui';
import { DESTINOS_SECUNDARIOS, destinosPara } from '../app/destinos';
import { guardarTema, leerTema } from '../app/tema';
import type { Tema } from '../app/tema';
import { useEnLinea } from '../app/useEnLinea';
import { useEscritorio } from '../app/useEscritorio';
import { useApp, usePendientes, useReconectar } from '../app/contexto';
import { HojaCambiarPin } from '../componentes/seguridad/HojaCambiarPin';
import { EntradaPin } from '../componentes/EntradaPin';
import { VerTutorial } from '../componentes/tutorial/contexto';
import { DESCRIPCIONES } from '../app/perfiles';
import { nombreRol } from '../datos/personas';
import { soportaBiometria } from '../seguridad/biometria';
import { ErrorPinIncorrecto } from '../seguridad/cripto';

const LEGALES = [
  { href: '/terminos/', texto: 'Términos' },
  { href: '/politica-de-datos/', texto: 'Política de datos' },
  { href: '/reembolsos/', texto: 'Reembolsos' },
  { href: '/politica-de-cookies/', texto: 'Política de cookies' },
  { href: '/eliminar-mis-datos/', texto: 'Eliminar mis datos' },
  { href: '/aviso-legal/', texto: 'Aviso legal' },
];

export function PaginaMas() {
  const [tema, setTema] = useState<Tema>(leerTema);
  const verTutorial = useContext(VerTutorial);
  const escritorio = useEscritorio();
  const { perfil, contexto, demo, sync, bloquear, cambiarRuta, cerrarYBorrar, acceso, db, api } =
    useApp();
  const { cambiarPerfilDemo } = useApp();
  const enLinea = useEnLinea();
  const falta = useReconectar();
  const [cambiandoPin, setCambiandoPin] = useState(false);
  // Con cuenta de usuario el PIN también cambia en el servidor.
  const enServidor = !cambiarPerfilDemo && acceso.claseCuenta() === 'usuario';
  const motivoPin = !enServidor
    ? null
    : !enLinea
      ? 'Sin señal. Para cambiar tu PIN necesitas conexión.'
      : falta
        ? 'Primero toca «Reconectar» para volver a conectar tu cuenta.'
        : null;
  const [dePlataforma, setDePlataforma] = useState(false);
  const { pendientes } = usePendientes();
  const sinSubir = useLiveQuery(async () => {
    const [fotos, decisiones] = await Promise.all([db.fotos.count(), db.decisiones.count()]);
    return { fotos, decisiones };
  }, [db]) ?? { fotos: 0, decisiones: 0 };
  const [confirmar, setConfirmar] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [sincronizando, setSincronizando] = useState(false);
  const [bioSoportada, setBioSoportada] = useState(false);
  const [bioActiva, setBioActiva] = useState(false);
  const [pidePin, setPidePin] = useState(false);
  const [pin, setPin] = useState('');
  const [errorPin, setErrorPin] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    void (async () => {
      const s = await soportaBiometria();
      const a = s ? await acceso.tieneBiometria() : false;
      if (vivo) {
        setBioSoportada(s);
        setBioActiva(a);
      }
    })();
    return () => {
      vivo = false;
    };
  }, [acceso]);

  // Solo decide si se muestra el atajo: el panel vuelve a pedir la contraseña y el servidor manda.
  const rol = contexto?.rol;
  useEffect(() => {
    if (demo || rol !== 'admin' || !enLinea) return;
    let vivo = true;
    void api.rpc('es_plataforma_admin', {}).then(
      (r) => vivo && setDePlataforma(r === true),
      () => undefined,
    );
    return () => {
      vivo = false;
    };
  }, [api, demo, rol, enLinea]);

  function elegir(t: Tema) {
    setTema(t);
    guardarTema(t);
  }

  async function activarBio(v: string) {
    setErrorPin(null);
    try {
      const ok = await acceso.activarBiometria(v);
      if (ok) {
        setBioActiva(true);
        setPidePin(false);
        setAviso('Listo: ya puedes desbloquear con tu huella o rostro.');
      } else {
        setPidePin(false);
        setAviso('Este teléfono no permite usar huella o rostro con Kuadra. Sigue usando tu PIN.');
      }
    } catch (err) {
      setErrorPin(err instanceof ErrorPinIncorrecto ? 'PIN incorrecto.' : 'No pudimos activarlo.');
    }
    setPin('');
  }

  return (
    <>
      <h1 className="pagina__titulo">Más</h1>

      <Tarjeta className="mas__bloque" aria-labelledby="mas-ayuda">
        <h2 id="mas-ayuda" className="mas__subtitulo">
          Ayuda
        </h2>
        <p className="pagina__apoyo">
          Preguntas frecuentes y guías paso a paso, también sin señal.
        </p>
        <div className="ficha__acciones">
          <NavLink to="/ayuda" className="boton boton--primario">
            <Icono id="book" />
            <span>Centro de ayuda</span>
          </NavLink>
          {verTutorial ? (
            <Boton variante="secundario" icono="book" onClick={verTutorial}>
              Ver tutorial
            </Boton>
          ) : null}
        </div>
      </Tarjeta>

      <Tarjeta className="mas__bloque" aria-labelledby="mas-cuenta">
        <h2 id="mas-cuenta" className="mas__subtitulo">
          Tu cuenta
        </h2>
        <p>
          <strong>{perfil?.nombre}</strong> ({perfil?.usuario})
        </p>
        <p className="pagina__apoyo">
          {contexto?.org_nombre} · {contexto?.ruta_nombre}
        </p>
        {demo ? (
          <p className="pagina__apoyo">Estás en la demostración con datos ficticios.</p>
        ) : null}
        <div className="ficha__acciones">
          <Boton
            variante="secundario"
            icono="sync"
            cargando={sincronizando}
            onClick={() => {
              setSincronizando(true);
              void sync
                .sincronizar({ forzar: true, descargar: true })
                .finally(() => setSincronizando(false));
            }}
          >
            Sincronizar ahora
          </Boton>
          <Boton variante="secundario" icono="lock" onClick={bloquear}>
            Bloquear ahora
          </Boton>
          <Boton
            variante="secundario"
            icono="route"
            onClick={() => {
              setAviso(null);
              void cambiarRuta().catch((e: unknown) =>
                setAviso(e instanceof Error ? e.message : null),
              );
            }}
          >
            Cambiar de ruta
          </Boton>
        </div>
        {aviso ? (
          <p className="pagina__apoyo" role="status">
            {aviso}
          </p>
        ) : null}
      </Tarjeta>

      {contexto ? (
        <Tarjeta className="mas__bloque" aria-labelledby="mas-perfil">
          <h2 id="mas-perfil" className="mas__subtitulo">
            Tu perfil
          </h2>
          <p>
            <strong>{nombreRol(contexto.rol)}</strong>
          </p>
          <p className="pagina__apoyo">{DESCRIPCIONES[contexto.rol]}</p>
          {dePlataforma ? (
            <a className="boton boton--secundario" href="/plataforma">
              <Icono id="shield" />
              <span>Ir al panel de plataforma</span>
            </a>
          ) : null}
        </Tarjeta>
      ) : null}

      {contexto?.rol === 'admin' ? (
        <Tarjeta className="mas__bloque">
          <NavLink to="/plan" className="mas__enlace">
            <Icono id="file-check" />
            <span>Mi plan</span>
            <Icono id="arrow" tamano={20} />
          </NavLink>
        </Tarjeta>
      ) : null}

      {escritorio ? null : (
        <Tarjeta aria-labelledby="mas-secciones" className="mas__bloque">
          <h2 id="mas-secciones" className="mas__subtitulo">
            Secciones
          </h2>
          <ul className="mas__lista">
            {destinosPara(DESTINOS_SECUNDARIOS, contexto?.rol).map((d) => (
              <li key={d.ruta}>
                <NavLink to={d.ruta} className="mas__enlace">
                  <Icono id={d.icono} />
                  <span>{d.etiqueta}</span>
                  <Icono id="arrow" tamano={20} />
                </NavLink>
              </li>
            ))}
          </ul>
        </Tarjeta>
      )}

      <Tarjeta className="mas__bloque">
        <fieldset className="tema">
          <legend className="mas__subtitulo">Tema</legend>
          <p className="pagina__apoyo">
            El modo Sol sube el contraste para leer mejor bajo la luz directa.
          </p>
          <div className="tema__opciones">
            {(
              [
                ['normal', 'Normal'],
                ['sol', 'Sol (alto contraste)'],
              ] as const
            ).map(([valor, texto]) => (
              <label key={valor} className="tema__opcion">
                <input
                  type="radio"
                  name="tema"
                  value={valor}
                  checked={tema === valor}
                  onChange={() => elegir(valor)}
                />
                <span>{texto}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </Tarjeta>

      <Tarjeta className="mas__bloque" aria-labelledby="mas-seguridad">
        <h2 id="mas-seguridad" className="mas__subtitulo">
          Seguridad
        </h2>
        <p className="pagina__apoyo">
          Kuadra se bloquea sola a los 5 minutos sin uso. Si te equivocas 5 veces con el PIN en este
          teléfono, se borran los datos guardados aquí.
        </p>
        <Boton
          variante="secundario"
          icono="lock"
          disabled={motivoPin !== null}
          aria-describedby={motivoPin ? 'motivo-pin' : undefined}
          onClick={() => setCambiandoPin(true)}
        >
          Cambiar mi PIN
        </Boton>
        {motivoPin ? (
          <p id="motivo-pin" className="pagina__apoyo">
            {motivoPin}
          </p>
        ) : null}
        {bioSoportada ? (
          bioActiva ? (
            <Boton
              variante="secundario"
              onClick={() => void acceso.desactivarBiometria().then(() => setBioActiva(false))}
            >
              Quitar huella o rostro
            </Boton>
          ) : (
            <Boton variante="secundario" onClick={() => setPidePin(true)}>
              Activar huella o rostro
            </Boton>
          )
        ) : null}
        <Boton variante="peligro" onClick={() => setConfirmar(true)}>
          Cerrar sesión y borrar datos de este teléfono
        </Boton>
      </Tarjeta>

      <footer className="legales">
        <ul className="legales__lista">
          {LEGALES.map((l) => (
            <li key={l.href}>
              <a href={l.href} target="_blank" rel="noopener">
                {l.texto}
              </a>
            </li>
          ))}
          <li>
            <button type="button" data-pl-cookies>
              Configurar cookies
            </button>
          </li>
        </ul>
      </footer>

      {confirmar ? (
        <Hoja titulo="¿Cerrar sesión y borrar datos?" onCerrar={() => setConfirmar(false)}>
          <p>
            Se borra todo lo guardado en este teléfono.
            {pendientes > 0
              ? ` Tienes ${pendientes} ${pendientes === 1 ? 'registro' : 'registros'} sin enviar que se perderían.`
              : ' No tienes registros sin enviar.'}
            {sinSubir.fotos > 0 ? ` Fotos sin subir que se perderían: ${sinSubir.fotos}.` : ''}
            {sinSubir.decisiones > 0
              ? ` Decisiones de verificación sin enviar: ${sinSubir.decisiones}.`
              : ''}
          </p>
          <div className="hoja__acciones">
            <Boton variante="peligro" onClick={() => void cerrarYBorrar()}>
              Sí, cerrar y borrar
            </Boton>
            <Boton variante="secundario" onClick={() => setConfirmar(false)}>
              Cancelar
            </Boton>
          </div>
        </Hoja>
      ) : null}

      {cambiandoPin ? <HojaCambiarPin onCerrar={() => setCambiandoPin(false)} /> : null}

      {pidePin ? (
        <Hoja titulo="Confirma tu PIN" onCerrar={() => setPidePin(false)}>
          <EntradaPin
            valor={pin}
            onCambio={setPin}
            onCompleto={(v) => void activarBio(v)}
            etiqueta="Tu PIN actual"
          />
          {errorPin ? (
            <p className="campo__error" role="alert">
              {errorPin}
            </p>
          ) : null}
        </Hoja>
      ) : null}
    </>
  );
}
