import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { NavLink, Outlet, Route, Routes } from 'react-router';
import { useApp } from '../app/contexto';
import { useEnLinea } from '../app/useEnLinea';
import { AvisoError, SinSenal } from '../componentes/SinSenal';
import { ErrorApi } from '../datos/api';
import { Boton, CampoTexto, Tarjeta } from '../ui';
import { mensajePanel, Panel } from './comunes';
import { PanelAjustes } from './Ajustes';
import { DetalleEmpresa } from './DetalleEmpresa';
import { Empresas } from './Empresas';
import { Pagos } from './Pagos';
import { Planes } from './Planes';
import { PanelResumen } from './Resumen';
import { Solicitudes } from './Solicitudes';
import { PaginaSoporte } from './Soporte';
import './plataforma.css';

const SECCIONES = [
  ['', 'Resumen'],
  ['empresas', 'Empresas'],
  ['pagos', 'Pagos'],
  ['solicitudes', 'Solicitudes'],
  ['planes', 'Planes'],
  ['ajustes', 'Ajustes'],
] as const;

/** Panel de PascalIA. Acceso propio con correo y contraseña; no se guarda la sesión. */
export function Plataforma() {
  const { api, demo } = useApp();
  const enLinea = useEnLinea();
  const [dentro, setDentro] = useState(false);
  const valor = useMemo(() => ({ api: api.plataforma, enLinea }), [api, enLinea]);
  if (!dentro) return <Entrada onDentro={() => setDentro(true)} />;
  return (
    <Panel.Provider value={valor}>
      <div className="panel">
        <a href="#contenido" className="saltar">
          Saltar al contenido
        </a>
        <header className="panel__barra">
          <div className="marca">
            <img src="/flower.svg" alt="" width={32} height={32} />
            <span className="marca__nombre">Kuadra · Plataforma</span>
          </div>
          <Boton
            variante="fantasma"
            onClick={() => {
              void api.plataforma.salir();
              setDentro(false);
            }}
          >
            Salir
          </Boton>
          <nav aria-label="Secciones de la plataforma" className="panel__nav">
            {SECCIONES.map(([ruta, etiqueta]) => (
              <NavLink
                key={ruta}
                to={`/plataforma${ruta ? `/${ruta}` : ''}`}
                end={!ruta}
                className="panel__enlace"
              >
                {etiqueta}
              </NavLink>
            ))}
          </nav>
        </header>
        <main id="contenido" tabIndex={-1} className="panel__contenido">
          {demo ? (
            <p className="banner" role="note">
              <span>Datos de demostración ficticios</span>
            </p>
          ) : null}
          {!enLinea ? <SinSenal para="usar el panel" /> : null}
          <p className="pagina__apoyo">
            Aquí ves cuentas, planes y cuántas rutas y usuarios hay. No se ven clientes, créditos,
            saldos ni recaudos de ninguna empresa, salvo que ella autorice soporte temporal.
          </p>
          <Routes>
            <Route path="/plataforma" element={<Outlet />}>
              <Route index element={<PanelResumen />} />
              <Route path="empresas" element={<Empresas />} />
              <Route path="empresas/:id" element={<DetalleEmpresa />} />
              <Route path="empresas/:id/soporte" element={<PaginaSoporte />} />
              <Route path="pagos" element={<Pagos />} />
              <Route path="solicitudes" element={<Solicitudes />} />
              <Route path="planes" element={<Planes />} />
              <Route path="ajustes" element={<PanelAjustes />} />
              <Route path="*" element={<PanelResumen />} />
            </Route>
          </Routes>
        </main>
      </div>
    </Panel.Provider>
  );
}

function Entrada({ onDentro }: { onDentro(): void }) {
  const { api } = useApp();
  const enLinea = useEnLinea();
  const [correo, setCorreo] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [entrando, setEntrando] = useState(false);
  const [visible, setVisible] = useState(false);

  async function entrar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!correo.trim() || !contrasena) {
      setError('Escribe tu correo y tu contraseña.');
      return;
    }
    setEntrando(true);
    try {
      await api.plataforma.entrar(correo.trim(), contrasena);
      if (await api.plataforma.esAdmin()) {
        onDentro();
        return;
      }
      await api.plataforma.salir();
      setError('Esta cuenta no tiene acceso al panel de plataforma.');
    } catch (err) {
      const codigo = err instanceof ErrorApi ? err.codigo : null;
      setError(
        codigo === 'credenciales'
          ? 'Correo o contraseña incorrectos. Es la misma contraseña de tu cuenta de PascalIA.'
          : codigo === 'intentos'
            ? 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.'
            : codigo === 'no_disponible'
              ? 'No pudimos comprobar tu contraseña. Vuelve a intentarlo en un momento.'
              : mensajePanel(err),
      );
    }
    setEntrando(false);
  }

  return (
    <main className="panel-entrada" id="contenido" tabIndex={-1}>
      <Tarjeta className="panel-entrada__tarjeta">
        <div className="marca">
          <img src="/flower.svg" alt="" width={32} height={32} />
          <span className="marca__nombre">Kuadra</span>
        </div>
        <h1 className="pagina__titulo">Panel de plataforma</h1>
        <p className="pagina__apoyo">Solo para el equipo de PascalIA.</p>
        {!enLinea ? <SinSenal para="entrar al panel" /> : null}
        <form className="formulario" onSubmit={(e) => void entrar(e)} noValidate>
          <CampoTexto
            etiqueta="Correo"
            type="email"
            autoComplete="username"
            value={correo}
            onChange={(e) => setCorreo(e.target.value)}
          />
          <CampoTexto
            etiqueta="Contraseña"
            type={visible ? 'text' : 'password'}
            autoComplete="current-password"
            value={contrasena}
            onChange={(e) => setContrasena(e.target.value)}
          />
          <Boton variante="fantasma" onClick={() => setVisible((v) => !v)}>
            {visible ? 'Ocultar contraseña' : 'Ver contraseña'}
          </Boton>
          <AvisoError texto={error} />
          <Boton type="submit" cargando={entrando} disabled={!enLinea}>
            Entrar al panel
          </Boton>
        </form>
        <a className="panel-entrada__volver" href="/">
          Volver al inicio
        </a>
      </Tarjeta>
    </main>
  );
}
