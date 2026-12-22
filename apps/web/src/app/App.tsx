import { Route, Routes } from 'react-router';
import { Shell } from './Shell';
import { useApp } from './contexto';
import { PaginaRuta } from '../pages/PaginaRuta';
import { PaginaCaja } from '../pages/PaginaCaja';
import { PaginaMas } from '../pages/PaginaMas';
import { PaginaPendiente } from '../pages/PaginaPendiente';
import { PaginaDisenio } from '../pages/PaginaDisenio';
import { PaginaCobros } from '../pages/PaginaCobros';
import { PaginaClientes } from '../pages/PaginaClientes';
import { PaginaCliente } from '../pages/PaginaCliente';
import { PaginaClienteNuevo } from '../pages/PaginaClienteNuevo';
import { PaginaGastos } from '../pages/PaginaGastos';
import { PantallaAcceso } from '../pages/PantallaAcceso';
import { PantallaDesbloqueo } from '../pages/PantallaDesbloqueo';
import { PantallaSelector } from '../pages/PantallaSelector';
import { PantallaCrearPin } from '../pages/PantallaCrearPin';
import { PaginaVerificacion } from '../pages/PaginaVerificacion';
import { PaginaMapa } from '../pages/PaginaMapa';
import { PaginaReportes } from '../pages/PaginaReportes';
import { PaginaConfiguracion } from '../pages/PaginaConfiguracion';
import { SeccionRutas } from '../componentes/config/SeccionRutas';
import { SeccionPersonas } from '../componentes/config/SeccionPersonas';
import { SeccionPlantillas } from '../componentes/config/SeccionPlantillas';
import { SeccionEmpresa } from '../componentes/config/SeccionEmpresa';

export function App() {
  const { fase } = useApp();
  if (fase === 'iniciando') return <p className="cargando-app">Cargando Kuadra…</p>;
  if (fase === 'acceso') return <PantallaAcceso />;
  if (fase === 'crear-pin') return <PantallaCrearPin />;
  if (fase === 'bloqueada') return <PantallaDesbloqueo />;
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
        {/* Las secciones se listan en componentes/config/secciones.ts */}
        <Route path="configuracion" element={<PaginaConfiguracion />}>
          <Route path="rutas" element={<SeccionRutas />} />
          <Route path="personas" element={<SeccionPersonas />} />
          <Route path="plantillas" element={<SeccionPlantillas />} />
          <Route path="empresa" element={<SeccionEmpresa />} />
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
