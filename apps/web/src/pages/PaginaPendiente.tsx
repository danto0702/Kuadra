import { Icono, Tarjeta } from '../ui';

export interface PaginaPendienteProps {
  titulo: string;
  frase: string;
  icono: string;
  /** Etapa del plan en que estará disponible. */
  etapa?: number;
}

export function PaginaPendiente({ titulo, frase, icono, etapa }: PaginaPendienteProps) {
  return (
    <>
      <h1 className="pagina__titulo">{titulo}</h1>
      <Tarjeta className="vacio">
        <span className="vacio__icono">
          <Icono id={icono} tamano={32} />
        </span>
        <p className="vacio__frase">{frase}</p>
        {etapa !== undefined ? (
          <p className="vacio__etapa">Disponible en la etapa {etapa}</p>
        ) : null}
      </Tarjeta>
    </>
  );
}
