import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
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
import { App } from './app/App';
import { aplicarTemaGuardado } from './app/tema';
import { ProveedorApp } from './app/contexto';
import { crearEntorno, esDemo } from './app/entorno';

aplicarTemaGuardado();
const raiz = document.getElementById('raiz');
if (!raiz) throw new Error('Falta el elemento #raiz');

// El módulo de datos (Supabase o la demostración) se descarga solo cuando se necesita.
void crearEntorno(esDemo()).then((entorno) => {
  createRoot(raiz).render(
    <StrictMode>
      <ProveedorApp entorno={entorno}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ProveedorApp>
    </StrictMode>,
  );
});
