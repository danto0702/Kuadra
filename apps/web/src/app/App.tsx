import { lazy, Suspense, useEffect, useState } from 'react';
import { Route, Routes, useLocation } from 'react-router';
import { Shell } from './Shell';
import { useApp } from './contexto';
import { guardarPerfil, olvidarPerfil, PERFILES_ELEGIBLES } from './perfiles';
import type { PerfilElegible } from './perfiles';
import { PaginaRuta } from '../pages/PaginaRuta';
import { ProveedorAyuda } from '../ayuda/ProveedorAyuda';
import { PaginaAyuda } from '../pages/PaginaAyuda';
import { PaginaCaja } from '../pages/PaginaCaja';
import { PaginaMas } from '../pages/PaginaMas';
import { PaginaPendiente } from '../pages/PaginaPendiente';
import { PaginaDisenio } from '../pages/PaginaDisenio';
import { PaginaCobros } from '../pages/PaginaCobros';
import { PaginaClientes } from '../pages/PaginaClientes';
import { PaginaCliente } from '../pages/PaginaCliente';
import { PaginaClienteNuevo } from '../pages/PaginaClienteNuevo';
import { PaginaGastos } from '../pages/PaginaGastos';
import { PantallaEntrada } from '../pages/PantallaEntrada';
import { PantallaPortada } from '../pages/PantallaPortada';
import { PantallaDesbloqueo } from '../pages/PantallaDesbloqueo';
import { PantallaSelector } from '../pages/PantallaSelector';
import { PantallaCrearPin } from '../pages/PantallaCrearPin';
import { PaginaVerificacion } from '../pages/PaginaVerificacion';
import { PaginaMapa } from '../pages/PaginaMapa';
import { PaginaReportes } from '../pages/PaginaReportes';
import { PaginaConfiguracion } from '../pages/PaginaConfiguracion';
import { PaginaPlan } from '../pages/PaginaPlan';
import { SeccionRutas } from '../componentes/config/SeccionRutas';
import { SeccionPersonas } from '../componentes/config/SeccionPersonas';
import { SeccionPlantillas } from '../componentes/config/SeccionPlantillas';
import { SeccionEmpresa } from '../componentes/config/SeccionEmpresa';
import { SeccionPagos } from '../componentes/config/SeccionPagos';
import { SeccionSoporte } from '../componentes/config/SeccionSoporte';

/** El panel de plataforma se descarga solo cuando alguien entra a /plataforma. */
const Plataforma = lazy(() =>
  import('../plataforma/Plataforma').then((m) => ({ default: m.Plataforma })),
);

export function App() {
  const { pathname } = useLocation();
  // El panel de plataforma tiene su propio acceso: no depende de empresa, ruta, perfil ni del PIN
  // de este teléfono, y no lleva la ayuda de la app.
  if (pathname === '/plataforma' || pathname.startsWith('/plataforma/')) {
    return (
      <Suspense fallback={<p className="cargando-app">Cargando el panel…</p>}>
        <Plataforma />
      </Suspense>
    );
  }
  return (
    <ProveedorAyuda>
      <Pantallas />
    </ProveedorAyuda>
  );
}

function Pantallas() {
  const { fase, demo, contexto } = useApp();
  const { pathname } = useLocation();
  // La página principal abre en el selector de perfil aunque ya haya una cuenta en el dispositivo.
  // El bloqueo por inactividad y las direcciones internas van directo al PIN.
  const [portada, setPortada] = useState(() => !demo && pathname === '/');
  const [elegido, setElegido] = useState<PerfilElegible | null>(null);
  const rol = contexto?.rol;
  useEffect(() => {
    if (fase !== 'lista') return;
    setPortada(false);
    setElegido(null);
    if (demo || !rol) return;
    const perfil = PERFILES_ELEGIBLES.find((p) => p === rol);
    if (perfil) guardarPerfil(perfil);
    else olvidarPerfil();
  }, [fase, demo, rol]);
  if (fase === 'iniciando') return <p className="cargando-app">Cargando Kuadra…</p>;
  if (fase === 'acceso') return <PantallaEntrada inicial={elegido} />;
  if (fase === 'crear-pin') return <PantallaCrearPin />;
  if (fase === 'bloqueada') {
    return portada ? (
      <PantallaPortada onContinuar={() => setPortada(false)} onOtraCuenta={setElegido} />
    ) : (
      <PantallaDesbloqueo onCambiarPerfil={() => setPortada(true)} />
    );
  }
  if (fase === 'elegir') return <PantallaSelector />;
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<PaginaRuta />} />
        <Route path="cobros" element={<PaginaCobros />} />
        <Route path="caja" element={<PaginaCaja />} />
        <Route path="mas" element={<PaginaMas />} />
        <Route path="clientes" element={<PaginaClientes />} />
        <Route path="clientes/nuevo" element={<PaginaClienteNuevo />} />
        <Route path="clientes/:id" element={<PaginaCliente />} />
        <Route path="gastos" element={<PaginaGastos />} />
        <Route path="mapa" element={<PaginaMapa />} />
        <Route path="verificacion" element={<PaginaVerificacion />} />
        <Route path="reportes" element={<PaginaReportes />} />
        <Route path="plan" element={<PaginaPlan />} />
        <Route path="ayuda" element={<PaginaAyuda />} />
        {/* Las secciones se listan en componentes/config/secciones.ts */}
        <Route path="configuracion" element={<PaginaConfiguracion />}>
          <Route path="rutas" element={<SeccionRutas />} />
          <Route path="personas" element={<SeccionPersonas />} />
          <Route path="plantillas" element={<SeccionPlantillas />} />
          <Route path="empresa" element={<SeccionEmpresa />} />
          <Route path="pagos" element={<SeccionPagos />} />
          <Route path="soporte" element={<SeccionSoporte />} />
        </Route>
        {import.meta.env.DEV ? <Route path="disenio" element={<PaginaDisenio />} /> : null}
        <Route
          path="*"
          element={
            <PaginaPendiente
              titulo="No encontramos esta página"
              icono="search"
              frase="Revisa la dirección o vuelve a tu ruta desde el menú."
            />
          }
        />
      </Route>
    </Routes>
  );
}
