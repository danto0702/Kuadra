export interface IconoProps {
  /** Id del símbolo en /iconos.svg (money, route, check...). */
  id: string;
  /** Si se da, el icono se anuncia a lectores de pantalla; si no, es decorativo. */
  etiqueta?: string;
  tamano?: number;
  className?: string;
}

export function Icono({ id, etiqueta, tamano = 24, className }: IconoProps) {
  const accesible = etiqueta
    ? ({ role: 'img', 'aria-label': etiqueta } as const)
    : ({ 'aria-hidden': true, focusable: false } as const);
  return (
    <svg
      className={['icono', className].filter(Boolean).join(' ')}
      width={tamano}
      height={tamano}
      {...accesible}
    >
      <use href={`/iconos.svg#${id}`} />
    </svg>
  );
}
