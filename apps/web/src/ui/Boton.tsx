import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Icono } from './Icono';

export type VarianteBoton = 'primario' | 'secundario' | 'peligro' | 'fantasma';

export interface BotonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variante?: VarianteBoton;
  cargando?: boolean;
  /** Id de icono del sprite, opcional, a la izquierda del texto. */
  icono?: string;
  children: ReactNode;
}

export function Boton({
  variante = 'primario',
  cargando = false,
  icono,
  disabled,
  className,
  children,
  type = 'button',
  ...resto
}: BotonProps) {
  return (
    <button
      {...resto}
      type={type}
      disabled={disabled || cargando}
      aria-busy={cargando || undefined}
      className={['boton', `boton--${variante}`, className].filter(Boolean).join(' ')}
    >
      {cargando ? <Icono id="sync" className="girar" /> : icono ? <Icono id={icono} /> : null}
      <span>{cargando ? 'Un momento…' : children}</span>
    </button>
  );
}
