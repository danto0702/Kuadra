import { Link } from 'react-router';
import { Icono } from '../ui';

export function SinSenal({ para }: { para: string }) {
  return (
    <p className="banner" role="status">
      <Icono id="wifi-off" />
      <span>Sin señal. Para {para} necesitas conexión.</span>
    </p>
  );
}

export function AvisoError({ texto, conPlan }: { texto: string | null; conPlan?: boolean }) {
  return texto ? (
    <p className="campo__error" role="alert">
      {texto}
      {conPlan ? (
        <>
          {' '}
          <Link to="/plan" className="enlace-plan">
            Ver mi plan
          </Link>
        </>
      ) : null}
    </p>
  ) : null;
}
