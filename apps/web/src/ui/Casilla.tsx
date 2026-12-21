import { useId } from 'react';
import type { InputHTMLAttributes, ReactNode } from 'react';

export interface CasillaProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'id'> {
  children: ReactNode;
}

/** Casilla de verificación con área táctil de 48 px (la etiqueta completa es el objetivo). */
export function Casilla({ children, className, ...resto }: CasillaProps) {
  const id = useId();
  return (
    <label htmlFor={id} className={['casilla', className].filter(Boolean).join(' ')}>
      <input {...resto} id={id} type="checkbox" />
      <span>{children}</span>
    </label>
  );
}
