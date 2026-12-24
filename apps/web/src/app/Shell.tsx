import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { Icono, IndicadorConexion, IndicadorPendientes } from '../ui';
import { useApp, usePendientes } from './contexto';
import { DESTINOS_ESCRITORIO, DESTINOS_PRINCIPALES, destinosPara } from './destinos';
import type { Destino } from './destinos';
import { useEscritorio } from './useEscritorio';
import { AvisoSuscripcion } from '../componentes/AvisoSuscripcion';
import { AvisoReconectar } from '../componentes/seguridad/AvisoReconectar';
import { VerTutorial } from '../componentes/tutorial/contexto';
import { pasosPara } from '../componentes/tutorial/pasos';
import { Tutorial } from '../componentes/tutorial/Tutorial';
import { marcarTutorialVisto, tutorialVisto } from '../componentes/tutorial/vistos';

function Enlaces({ destinos }: { destinos: Destino[] }) {
  return (
    <ul className="nav__lista">
      {destinos.map((d) => (
        <li key={d.ruta} className="nav__item">
          <NavLink to={d.ruta} end={d.ruta === '/'} className="nav__enlace" data-tour={d.ruta}>
            <Icono id={d.icono} />
            <span>{d.etiqueta}</span>
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

function Marca() {
  return (
    <div className="marca">
      <img src="/flower.svg" alt="" width={32} height={32} />
      <span className="marca__nombre">Kuadra</span>
    </div>
  );
}

export function Shell() {
  const escritorio = useEscritorio();
  const { pendientes, rechazados } = usePendientes();
  const { demo, contexto, cambiarPerfilDemo } = useApp();
  const navegar = useNavigate();
  const rol = contexto?.rol;
  const pasos = rol ? pasosPara(rol, escritorio, !!cambiarPerfilDemo) : [];
  // Solo en el primer ingreso de esta persona en este dispositivo, y en la demostración, al elegir perfil.
  // Si la app se bloquea antes de terminar, este componente se desmonta y vuelve a abrirse.
  const [tutorial, setTutorial] = useState(
    () =>
      (!demo || !!cambiarPerfilDemo) &&
      !!contexto &&
      pasos.length > 0 &&
      !tutorialVisto(contexto.perfil_id, contexto.rol, demo),
  );
  function cerrarTutorial() {
    if (contexto) marcarTutorialVisto(contexto.perfil_id, contexto.rol, demo);
    setTutorial(false);
  }
  return (
    <div className={`shell ${escritorio ? 'shell--escritorio' : 'shell--movil'}`}>
      <a href="#contenido" className="saltar">
        Saltar al contenido
      </a>
      {escritorio ? (
        <aside className="lateral">
          <Marca />
          <nav aria-label="Principal" className="nav nav--lateral">
            <Enlaces destinos={destinosPara(DESTINOS_ESCRITORIO, contexto?.rol)} />
          </nav>
          <div className="lateral__pie">
            <NavLink to="/ayuda" className="nav__enlace lateral__ayuda">
              <Icono id="book" />
              <span>Ayuda</span>
            </NavLink>
            <IndicadorPendientes pendientes={pendientes} rechazados={rechazados} />
            <IndicadorConexion />
          </div>
        </aside>
      ) : (
        <header className="superior">
          <Marca />
          <div className="superior__estado">
            <IndicadorPendientes pendientes={pendientes} rechazados={rechazados} />
            <IndicadorConexion />
          </div>
        </header>
      )}
      <main id="contenido" tabIndex={-1} className="contenido">
        <div className="contenido__ancho">
          {demo ? (
            <div className="banner banner--demo" role="note">
              <Icono id="alert" />
              <span>Datos de demostración ficticios</span>
              {cambiarPerfilDemo ? (
                <span className="banner__acciones">
                  <button type="button" onClick={() => void cambiarPerfilDemo()}>
                    Cambiar perfil
                  </button>
                  <a href="/planes">Pedir mi prueba</a>
                </span>
              ) : null}
            </div>
          ) : null}
          <AvisoReconectar />
          <AvisoSuscripcion />
          <VerTutorial.Provider value={pasos.length > 0 ? () => setTutorial(true) : null}>
            <Outlet />
          </VerTutorial.Provider>
        </div>
      </main>
      {escritorio ? null : (
        <nav aria-label="Principal" className="nav nav--inferior">
          <Enlaces destinos={DESTINOS_PRINCIPALES} />
        </nav>
      )}
      {tutorial && pasos.length > 0 ? (
        <Tutorial
          pasos={pasos}
          escritorio={escritorio}
          onCerrar={cerrarTutorial}
          accionFinal={
            rol === 'admin' && !contexto?.ruta_id
              ? {
                  texto: 'Crear mi primera ruta',
                  hacer: () => {
                    cerrarTutorial();
                    void navegar('/configuracion/rutas');
                  },
                }
              : undefined
          }
        />
      ) : null}
    </div>
  );
}
