import { NavLink, Outlet } from 'react-router';
import { Icono, IndicadorConexion, IndicadorPendientes } from '../ui';
import { useApp, usePendientes } from './contexto';
import { DESTINOS_ESCRITORIO, DESTINOS_PRINCIPALES, destinosPara } from './destinos';
import type { Destino } from './destinos';
import { useEscritorio } from './useEscritorio';
import { AvisoSuscripcion } from '../componentes/AvisoSuscripcion';

function Enlaces({ destinos }: { destinos: Destino[] }) {
  return (
    <ul className="nav__lista">
      {destinos.map((d) => (
        <li key={d.ruta} className="nav__item">
          <NavLink to={d.ruta} end={d.ruta === '/'} className="nav__enlace">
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
  const { demo, contexto } = useApp();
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
            <p className="banner" role="note">
              <Icono id="alert" />
              <span>Datos de demostración ficticios</span>
            </p>
          ) : null}
          <AvisoSuscripcion />
          <Outlet />
        </div>
      </main>
      {escritorio ? null : (
        <nav aria-label="Principal" className="nav nav--inferior">
          <Enlaces destinos={DESTINOS_PRINCIPALES} />
        </nav>
      )}
    </div>
  );
}
