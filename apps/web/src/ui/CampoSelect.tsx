import { useId } from 'react';
import type { SelectHTMLAttributes } from 'react';

export interface CampoSelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id'> {
  etiqueta: string;
  ayuda?: string;
  error?: string;
}

export function CampoSelect({ etiqueta, ayuda, error, children, ...resto }: CampoSelectProps) {
  const id = useId();
  const describe = [ayuda ? `${id}-ayuda` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="campo">
      <label htmlFor={id} className="campo__etiqueta">
        {etiqueta}
      </label>
      {ayuda ? (
        <p id={`${id}-ayuda`} className="campo__ayuda">
          {ayuda}
        </p>
      ) : null}
      <select
        {...resto}
        id={id}
        className="campo__entrada"
        aria-invalid={error ? true : undefined}
        aria-describedby={describe || undefined}
      >
        {children}
      </select>
      {error ? (
        <p id={`${id}-error`} className="campo__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
