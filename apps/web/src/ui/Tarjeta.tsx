import type { ElementType, HTMLAttributes } from 'react';

export interface TarjetaProps extends HTMLAttributes<HTMLElement> {
  como?: ElementType;
}

export function Tarjeta({ como: Etiqueta = 'section', className, ...resto }: TarjetaProps) {
  return <Etiqueta {...resto} className={['tarjeta', className].filter(Boolean).join(' ')} />;
}
