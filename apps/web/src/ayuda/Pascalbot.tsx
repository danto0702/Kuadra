/** El botón permanente de ayuda. El panel de conversación se descarga solo al tocarlo. */
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Rol } from '../datos/tipos';
import type { Mensaje } from './conversacion';
import './pascalbot.css';

const PanelBot = lazy(() => import('./PanelBot').then((m) => ({ default: m.PanelBot })));

const CLAVE_GLOBO = 'kuadra.pascalbot.globo';

function globoPendiente(): boolean {
  try {
    return window.localStorage.getItem(CLAVE_GLOBO) === null;
  } catch {
    return false;
  }
}

export interface PascalbotProps {
  abierto: boolean;
  onAbrir(): void;
  onCerrar(): void;
  mensajes: Mensaje[];
  setMensajes: Dispatch<SetStateAction<Mensaje[]>>;
  rol: Rol | null;
  /** Pantalla actual: decide las preguntas sugeridas. */
  ruta: string;
  onIr(ruta: string): void;
  onGuia?(id: string): void;
}

export function Pascalbot({ abierto, onAbrir, onCerrar, ...panel }: PascalbotProps) {
  const boton = useRef<HTMLButtonElement>(null);
  const [globo, setGlobo] = useState(globoPendiente);

  // El saludo se va solo, o al cerrarlo o abrir el chat, y no vuelve en este dispositivo.
  const despedir = useCallback(() => {
    setGlobo(false);
    try {
      window.localStorage.setItem(CLAVE_GLOBO, '1');
    } catch {
      // Sin almacenamiento, saldrá otra vez la próxima.
    }
  }, []);
  useEffect(() => {
    if (!globo) return;
    const id = window.setTimeout(despedir, 9000);
    return () => window.clearTimeout(id);
  }, [globo, despedir]);

  useEffect(() => {
    if (abierto) despedir();
  }, [abierto, despedir]);

  function cerrar() {
    onCerrar();
    boton.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <div className="pascalbot">
        {globo && !abierto ? (
          <div className="pascalbot__globo">
            <span>¿Dudas? Pregúntame</span>
            <button type="button" aria-label="Cerrar aviso de Pascalbot" onClick={despedir}>
              ×
            </button>
          </div>
        ) : null}
        <button
          ref={boton}
          type="button"
          className="pascalbot__boton"
          data-tour="pascalbot"
          aria-label="Pascalbot: ayuda de Kuadra"
          aria-haspopup="dialog"
          aria-expanded={abierto}
          onClick={() => (abierto ? cerrar() : onAbrir())}
        >
          <img src="/pascalbot/saluda-cara.webp" alt="" width={60} height={60} />
        </button>
      </div>
      {abierto ? (
        <Suspense fallback={null}>
          <PanelBot {...panel} onCerrar={cerrar} />
        </Suspense>
      ) : null}
    </>
  );
}
