import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Boton } from '../../ui';
import type { Paso } from './pasos';
import './tutorial.css';

interface Marco {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface TutorialProps {
  pasos: Paso[];
  escritorio: boolean;
  onCerrar(): void;
  /** Sustituye a «Empezar» en el último paso y deja «Cerrar» como opción. */
  accionFinal?: { texto: string; hacer(): void };
}

function medir(destino: string | undefined): Marco | null {
  if (!destino) return null;
  const r = document.querySelector(`[data-tour="${destino}"]`)?.getBoundingClientRect();
  if (!r || r.width === 0 || r.height === 0) return null;
  if (r.bottom <= 0 || r.top >= window.innerHeight) return null;
  if (r.right <= 0 || r.left >= window.innerWidth) return null;
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

export function Tutorial({ pasos, escritorio, onCerrar, accionFinal }: TutorialProps) {
  const [indice, setIndice] = useState(0);
  const [marco, setMarco] = useState<Marco | null>(null);
  const raiz = useRef<HTMLDivElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const cerrar = useRef(onCerrar);
  cerrar.current = onCerrar;
  const idTitulo = useId();
  const paso = pasos[indice]!;
  const ultimo = indice === pasos.length - 1;

  // Lo demás queda inerte mientras está abierto; al cerrar (o bloquearse la app) se devuelve.
  useEffect(() => {
    const previo = document.activeElement as HTMLElement | null;
    const inertes = Array.from(document.body.children).filter(
      (e) => e !== raiz.current && !e.hasAttribute('inert'),
    );
    inertes.forEach((e) => e.setAttribute('inert', ''));
    const desborde = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cerrar.current();
    };
    document.addEventListener('keydown', alTeclear, true);
    return () => {
      document.removeEventListener('keydown', alTeclear, true);
      inertes.forEach((e) => e.removeAttribute('inert'));
      document.body.style.overflow = desborde;
      if (previo?.isConnected && previo !== document.body) previo.focus({ preventScroll: true });
      else document.getElementById('contenido')?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => titulo.current?.focus(), [indice]);

  useLayoutEffect(() => {
    const actualizar = () => setMarco(medir(paso.destino));
    // Un enlace del menú lateral puede quedar fuera de vista en pantallas bajas.
    if (paso.destino) {
      document
        .querySelector(`[data-tour="${paso.destino}"]`)
        ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    actualizar();
    const cuadro = window.requestAnimationFrame(actualizar);
    window.addEventListener('resize', actualizar);
    window.addEventListener('orientationchange', actualizar);
    window.addEventListener('scroll', actualizar, true);
    return () => {
      window.cancelAnimationFrame(cuadro);
      window.removeEventListener('resize', actualizar);
      window.removeEventListener('orientationchange', actualizar);
      window.removeEventListener('scroll', actualizar, true);
    };
  }, [paso.destino, escritorio]);

  // En móvil la tarjeta va encima del enlace resaltado de la barra inferior.
  const sobreBarra = !escritorio && marco && marco.top > window.innerHeight / 2;
  const posicion: CSSProperties = sobreBarra
    ? { bottom: window.innerHeight - marco.top + 12, maxHeight: marco.top - 24 }
    : {};

  return createPortal(
    <div ref={raiz} className="tour">
      <div className={`tour__velo ${marco ? '' : 'tour__velo--oscuro'}`} />
      {marco ? (
        <div
          className="tour__anillo"
          data-testid="tour-anillo"
          aria-hidden="true"
          style={{
            top: marco.top - 2,
            left: marco.left - 2,
            width: marco.width + 4,
            height: marco.height + 4,
          }}
        />
      ) : null}
      <div
        className="tour__tarjeta"
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        style={posicion}
      >
        <div className="tour__cabeza">
          <p className="tour__cuenta">
            Paso {indice + 1} de {pasos.length}
          </p>
          <button type="button" className="tour__saltar" onClick={onCerrar}>
            Saltar tutorial
          </button>
        </div>
        <div className="tour__cuerpo">
          <h2 id={idTitulo} ref={titulo} tabIndex={-1} className="tour__titulo">
            {paso.titulo}
          </h2>
          {paso.parrafos.map((p) => (
            <p key={p}>{p}</p>
          ))}
          {paso.lista ? (
            <ol className="tour__lista">
              {paso.lista.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ol>
          ) : null}
        </div>
        <div className="tour__acciones">
          {indice > 0 ? (
            <Boton variante="secundario" onClick={() => setIndice(indice - 1)}>
              Anterior
            </Boton>
          ) : null}
          {!ultimo ? (
            <Boton onClick={() => setIndice(indice + 1)}>Siguiente</Boton>
          ) : accionFinal ? (
            <>
              <Boton variante="secundario" onClick={onCerrar}>
                Cerrar
              </Boton>
              <Boton className="tour__principal" onClick={accionFinal.hacer}>
                {accionFinal.texto}
              </Boton>
            </>
          ) : (
            <Boton onClick={onCerrar}>Empezar</Boton>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
