import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PascalbotPublico } from '../ayuda/PascalbotPublico';
import { PaginaActivar } from './PaginaActivar';
import { PaginaClave } from './PaginaClave';
import { PaginaPlanes } from './PaginaPlanes';
import { rutaPublica } from './rutas';
import type { RutaPublica } from './rutas';
import { tomarToken } from './token';
import './publico.css';

function pagina(ruta: RutaPublica, token: string | null) {
  // La llave reinicia la pantalla si se pega otro enlace en la misma pestaña.
  if (ruta === '/activar') return <PaginaActivar key={token} token={token} />;
  if (ruta === '/clave') return <PaginaClave key={token} token={token} />;
  return (
    <>
      <PaginaPlanes />
      <PascalbotPublico />
    </>
  );
}

export function montarPublico(contenedor: HTMLElement): void {
  const ruta = rutaPublica(window.location.pathname) ?? '/planes';
  const raiz = createRoot(contenedor);
  const pintar = (token: string | null) =>
    raiz.render(<StrictMode>{pagina(ruta, token)}</StrictMode>);
  if (ruta === '/planes') return pintar(null);
  pintar(tomarToken());
  window.addEventListener('hashchange', () => {
    const nuevo = tomarToken();
    if (nuevo) pintar(nuevo);
  });
}
