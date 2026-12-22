import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/geist';
import './styles/tokens.css';
import './styles/base.css';
import './ui/ui.css';
import './app/app.css';
import './app/cobranza.css';
import './app/mapa.css';
import './app/reportes.css';
import './app/config.css';
import './publico/acceso.css';
import { aplicarTemaGuardado } from './app/tema';
import { rutaPublica } from './publico/rutas';

aplicarTemaGuardado();
const raiz = document.getElementById('raiz');
if (!raiz) throw new Error('Falta el elemento #raiz');

/**
 * La app: se descarga aparte para que las páginas públicas no arranquen la sesión ni la base local.
 */
async function montarApp(contenedor: HTMLElement) {
  const [{ BrowserRouter }, { App }, { ProveedorApp }, { crearEntorno, esDemo }] =
    await Promise.all([
      import('react-router'),
      import('./app/App'),
      import('./app/contexto'),
      import('./app/entorno'),
    ]);
  // El módulo de datos (Supabase o la demostración) se descarga solo cuando se necesita.
  const entorno = await crearEntorno(esDemo());
  createRoot(contenedor).render(
    <StrictMode>
      <ProveedorApp entorno={entorno}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ProveedorApp>
    </StrictMode>,
  );
}

if (rutaPublica(window.location.pathname)) {
  void import('./publico/montar').then(({ montarPublico }) => montarPublico(raiz));
} else {
  void montarApp(raiz);
}
