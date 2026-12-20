import { useId } from 'react';
import type { InputHTMLAttributes } from 'react';

export interface CampoTextoProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  etiqueta: string;
  ayuda?: string;
  error?: string;
}

export function CampoTexto({ etiqueta, ayuda, error, className, ...resto }: CampoTextoProps) {
  const id = useId();
  const idAyuda = `${id}-ayuda`;
  const idError = `${id}-error`;
  const describe = [ayuda ? idAyuda : null, error ? idError : null].filter(Boolean).join(' ');
  return (
    <div className={['campo', className].filter(Boolean).join(' ')}>
      <label htmlFor={id} className="campo__etiqueta">
        {etiqueta}
      </label>
      {ayuda ? (
        <p id={idAyuda} className="campo__ayuda">
          {ayuda}
        </p>
      ) : null}
      <input
        {...resto}
        id={id}
        className="campo__entrada"
        aria-invalid={error ? true : undefined}
        aria-describedby={describe || undefined}
      />
      {error ? (
        <p id={idError} className="campo__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
