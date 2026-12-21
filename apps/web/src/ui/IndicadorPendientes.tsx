import { NavLink } from 'react-router';
import { Icono } from './Icono';

/** "3 sin enviar": cuántos registros esperan señal. Los rechazados llevan a Cobros. */
export function IndicadorPendientes({
  pendientes,
  rechazados = 0,
}: {
  pendientes: number;
  rechazados?: number;
}) {
  if (pendientes === 0 && rechazados === 0) {
    return (
      <span className="pendientes pendientes--ok" role="status">
        <Icono id="check" tamano={18} />
        <span>Todo enviado</span>
      </span>
    );
  }
  return (
    <span className="pendientes" role="status">
      {pendientes > 0 ? (
        <span className="pendientes__item">
          <Icono id="upload" tamano={18} />
          <span>{pendientes} sin enviar</span>
        </span>
      ) : null}
      {rechazados > 0 ? (
        <NavLink to="/cobros" className="pendientes__item pendientes__item--alerta">
          <Icono id="alert" tamano={18} />
          <span>
            {rechazados} {rechazados === 1 ? 'rechazado' : 'rechazados'}
          </span>
        </NavLink>
      ) : null}
    </span>
  );
}
