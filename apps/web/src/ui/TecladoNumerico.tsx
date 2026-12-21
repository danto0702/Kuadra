import { useEffect, useRef } from 'react';

export interface TecladoNumericoProps {
  onDigito(d: string): void;
  onBorrar(): void;
  /** Tecla extra a la izquierda del 0 (p. ej. "000" para pesos). */
  extra?: { texto: string; onPulsar(): void };
  onEnter?(): void;
  /** Escucha el teclado físico (PC). Por defecto sí. */
  fisico?: boolean;
  className?: string;
}

const DIGITOS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** Teclado numérico propio: teclas de 64 px, sin depender del teclado del sistema. */
export function TecladoNumerico({
  onDigito,
  onBorrar,
  extra,
  onEnter,
  fisico = true,
  className,
}: TecladoNumericoProps) {
  const acciones = useRef({ onDigito, onBorrar, onEnter });
  acciones.current = { onDigito, onBorrar, onEnter };

  useEffect(() => {
    if (!fisico) return;
    const alTeclear = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const escribiendo = el?.closest('input, textarea, select, [contenteditable="true"]');
      if (escribiendo || e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) acciones.current.onDigito(e.key);
      else if (e.key === 'Backspace') acciones.current.onBorrar();
      else if (e.key === 'Enter' && acciones.current.onEnter) {
        if (el?.closest('button, a')) return;
        acciones.current.onEnter();
      }
    };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [fisico]);

  return (
    <div
      className={['teclado', className].filter(Boolean).join(' ')}
      role="group"
      aria-label="Teclado numérico"
    >
      {DIGITOS.map((d) => (
        <button key={d} type="button" className="tecla" onClick={() => onDigito(d)}>
          {d}
        </button>
      ))}
      {extra ? (
        <button type="button" className="tecla tecla--aux" onClick={extra.onPulsar}>
          {extra.texto}
        </button>
      ) : (
        <span aria-hidden="true" />
      )}
      <button type="button" className="tecla" onClick={() => onDigito('0')}>
        0
      </button>
      <button type="button" className="tecla tecla--aux" onClick={onBorrar}>
        Borrar
      </button>
    </div>
  );
}
