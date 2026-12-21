import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface HojaProps {
  titulo: string;
  onCerrar(): void;
  children: ReactNode;
  /** Pantalla completa (p. ej. el QR del negocio). */
  completa?: boolean;
  /** Oculta el título visualmente (sigue siendo el nombre del diálogo). */
  tituloOculto?: boolean;
}

const ENFOCABLES =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Hoja inferior (móvil) o diálogo centrado (PC). Atrapa el foco y se cierra con Escape. */
export function Hoja({ titulo, onCerrar, children, completa, tituloOculto }: HojaProps) {
  const idTitulo = useId();
  const caja = useRef<HTMLDivElement>(null);
  const cerrar = useRef(onCerrar);
  cerrar.current = onCerrar;

  useEffect(() => {
    const previo = document.activeElement as HTMLElement | null;
    caja.current?.focus();
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        cerrar.current();
      } else if (e.key === 'Tab' && caja.current) {
        const lista = Array.from(caja.current.querySelectorAll<HTMLElement>(ENFOCABLES));
        if (lista.length === 0) return;
        const primero = lista[0]!;
        const ultimo = lista[lista.length - 1]!;
        if (
          e.shiftKey &&
          (document.activeElement === primero || document.activeElement === caja.current)
        ) {
          e.preventDefault();
          ultimo.focus();
        } else if (!e.shiftKey && document.activeElement === ultimo) {
          e.preventDefault();
          primero.focus();
        }
      }
    };
    document.addEventListener('keydown', alTeclear);
    const antes = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', alTeclear);
      document.body.style.overflow = antes;
      previo?.focus?.();
    };
  }, []);

  return createPortal(
    <div className={`hoja ${completa ? 'hoja--completa' : ''}`}>
      {/* Comodidad con el mouse; el teclado y el lector usan Escape o el botón "Cerrar". */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div className="hoja__fondo" onClick={onCerrar} />
      <div
        ref={caja}
        className="hoja__caja"
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        tabIndex={-1}
      >
        <div className="hoja__cabeza">
          <h2 id={idTitulo} className={tituloOculto ? 'solo-lectores' : 'hoja__titulo'}>
            {titulo}
          </h2>
          <button type="button" className="boton boton--fantasma hoja__cerrar" onClick={onCerrar}>
            Cerrar
          </button>
        </div>
        <div className="hoja__cuerpo">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
