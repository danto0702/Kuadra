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
  textoSaltar?: string;
  textoFinal?: string;
  /** Se llama con el botón final; sin esto, ese botón solo cierra. */
  onTerminar?(): void;
  /** Para los pasos con `ruta`. */
  irA?(ruta: string): void;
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

/** Sitio mínimo para la tarjeta junto a lo resaltado. */
const ALTO_TARJETA = 264;
/** Cuánto se espera a que aparezca el elemento de una guía. */
const ESPERA_ANCLA = 2000;

function elementoVisible(ancla: string): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${ancla}"]`)).find((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
}

/** Lo visible del elemento; si es muy alto, se recorta para que la tarjeta no lo tape. */
function medirAncla(ancla: string): Marco | null {
  const r = elementoVisible(ancla)?.getBoundingClientRect();
  if (!r) return null;
  const alto = window.innerHeight;
  const top = Math.max(r.top, 4);
  const left = Math.max(r.left, 4);
  const right = Math.min(r.right, window.innerWidth - 4);
  let bottom = Math.min(r.bottom, alto - 4);
  if (Math.max(top, alto - bottom) < ALTO_TARJETA) {
    bottom = Math.min(bottom, Math.max(top + 48, alto - ALTO_TARJETA));
  }
  if (bottom <= top || right <= left) return null;
  return { top, left, width: right - left, height: bottom - top };
}

/** Lleva el elemento cerca del borde de arriba, sin quedar bajo la cabecera. */
function acercar(e: HTMLElement) {
  const antes = e.style.scrollMarginTop;
  e.style.scrollMarginTop = '112px';
  e.scrollIntoView?.({ block: 'start', inline: 'nearest' });
  e.style.scrollMarginTop = antes;
}

export function Tutorial({
  pasos,
  escritorio,
  onCerrar,
  accionFinal,
  textoSaltar = 'Saltar tutorial',
  textoFinal = 'Empezar',
  onTerminar,
  irA,
}: TutorialProps) {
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

  const navegar = useRef(irA);
  navegar.current = irA;
  const ruta = paso.ruta;
  useEffect(() => {
    if (ruta) navegar.current?.(ruta);
  }, [ruta, indice]);

  // Guías: la pantalla puede tardar en pintar el elemento; se espera y se vuelve a medir.
  const ancla = paso.ancla;
  useLayoutEffect(() => {
    if (!ancla) return;
    const inicio = Date.now();
    let visto = 0;
    const actualizar = () => setMarco(medirAncla(ancla));
    const revisar = () => {
      const e = elementoVisible(ancla);
      if (e) {
        visto ||= Date.now();
        // Mientras la pantalla se acomoda, se vuelve a llevar a su sitio.
        if (Date.now() - visto < 500) acercar(e);
      }
      actualizar();
      if (Date.now() - inicio > ESPERA_ANCLA) window.clearInterval(cada);
    };
    const cada = window.setInterval(revisar, 100);
    revisar();
    window.addEventListener('resize', actualizar);
    window.addEventListener('scroll', actualizar, true);
    return () => {
      window.clearInterval(cada);
      window.removeEventListener('resize', actualizar);
      window.removeEventListener('scroll', actualizar, true);
    };
  }, [ancla, indice]);

  useLayoutEffect(() => {
    if (paso.ancla) return;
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
  }, [paso.destino, paso.ancla, escritorio]);

  // En móvil la tarjeta va encima del enlace resaltado de la barra inferior.
  // El botón de Pascalbot está abajo a la derecha también en PC, donde va la tarjeta.
  const sobreBarra =
    (!escritorio || paso.destino === 'pascalbot') && marco && marco.top > window.innerHeight / 2;
  let posicion: CSSProperties = sobreBarra
    ? { bottom: window.innerHeight - marco.top + 12, maxHeight: marco.top - 24 }
    : {};
  if (ancla && marco) {
    // En una guía el elemento puede estar en cualquier parte: la tarjeta va donde haya más sitio.
    const debajo = window.innerHeight - marco.top - marco.height;
    posicion =
      debajo >= marco.top
        ? { top: marco.top + marco.height + 12, bottom: 'auto', maxHeight: debajo - 24 }
        : { bottom: window.innerHeight - marco.top + 12, maxHeight: marco.top - 24 };
  }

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
            {textoSaltar}
          </button>
        </div>
        <div className="tour__cuerpo">
          <h2 id={idTitulo} ref={titulo} tabIndex={-1} className="tour__titulo">
            {paso.titulo}
          </h2>
          {paso.imagen ? (
            <img className="tour__imagen" src={paso.imagen} alt="Pascalbot saluda" />
          ) : null}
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
            <Boton onClick={onTerminar ?? onCerrar}>{textoFinal}</Boton>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
