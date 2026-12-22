import { useEffect, useRef } from 'react';
import type { PointerEvent as EventoPuntero } from 'react';
import { Boton, Icono } from '../ui';

export interface Vista {
  zoom: number;
  giro: number;
  x: number;
  y: number;
}

export const VISTA_INICIAL: Vista = { zoom: 1, giro: 0, x: 0, y: 0 };

export function acercar(v: Vista, factor: number): Vista {
  const zoom = Math.min(5, Math.max(1, v.zoom * factor));
  return zoom === 1 ? { ...v, zoom, x: 0, y: 0 } : { ...v, zoom };
}

export const girar = (v: Vista): Vista => ({ ...v, giro: (v.giro + 90) % 360 });

/** Comprobante con lupa (rueda, +/−, arrastrar) y rotación. */
export function VisorComprobante({
  url,
  alt,
  vista,
  onCambio,
}: {
  url: string;
  alt: string;
  vista: Vista;
  onCambio(f: (v: Vista) => Vista): void;
}) {
  const marco = useRef<HTMLDivElement>(null);
  const arrastre = useRef<{ x: number; y: number } | null>(null);

  // La rueda debe poder cancelar el desplazamiento de la página (oyente no pasivo).
  useEffect(() => {
    const el = marco.current;
    if (!el) return;
    const rueda = (e: WheelEvent) => {
      e.preventDefault();
      onCambio((v) => acercar(v, e.deltaY < 0 ? 1.15 : 1 / 1.15));
    };
    el.addEventListener('wheel', rueda, { passive: false });
    return () => el.removeEventListener('wheel', rueda);
  }, [onCambio]);

  function mover(e: EventoPuntero) {
    const a = arrastre.current;
    if (!a) return;
    const dx = e.clientX - a.x;
    const dy = e.clientY - a.y;
    arrastre.current = { x: e.clientX, y: e.clientY };
    onCambio((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
  }

  return (
    <div className="visor">
      <div
        ref={marco}
        className="visor__marco"
        onPointerDown={(e) => {
          arrastre.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={mover}
        onPointerUp={() => (arrastre.current = null)}
        onPointerCancel={() => (arrastre.current = null)}
      >
        <img
          className="visor__imagen"
          src={url}
          alt={alt}
          draggable={false}
          style={{
            transform: `translate(${vista.x}px, ${vista.y}px) scale(${vista.zoom}) rotate(${vista.giro}deg)`,
          }}
        />
      </div>
      <div className="visor__controles">
        <Boton variante="secundario" onClick={() => onCambio((v) => acercar(v, 1.25))}>
          Acercar
        </Boton>
        <Boton variante="secundario" onClick={() => onCambio((v) => acercar(v, 0.8))}>
          Alejar
        </Boton>
        <Boton variante="secundario" onClick={() => onCambio(girar)}>
          Girar
        </Boton>
      </div>
      <p className="pagina__apoyo">
        <Icono id="search" tamano={16} /> Rueda o +/− para la lupa, arrastra para mover, G para
        girar.
      </p>
    </div>
  );
}
