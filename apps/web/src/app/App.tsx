import { Route, Routes } from 'react-router';
import { Shell } from './Shell';
import { useApp } from './contexto';
import { PaginaRuta } from '../pages/PaginaRuta';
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

export function App() {
  const { fase } = useApp();
  if (fase === 'iniciando') return <p className="cargando-app">Cargando Kuadra…</p>;
  if (fase === 'acceso') return <PantallaAcceso />;
  if (fase === 'bloqueada') return <PantallaDesbloqueo />;
  if (fase === 'elegir') return <PantallaSelector />;
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<PaginaRuta />} />
        <Route path="cobros" element={<PaginaCobros />} />
        <Route
          path="caja"
          element={
            <PaginaPendiente
              titulo="Caja"
              icono="dash"
              etapa={5}
              frase="Aquí cerrarás la jornada y cuadrarás lo que recogiste con lo que entregas."
            />
          }
        />
        <Route path="mas" element={<PaginaMas />} />
        <Route path="clientes" element={<PaginaClientes />} />
        <Route path="clientes/nuevo" element={<PaginaClienteNuevo />} />
        <Route path="clientes/:id" element={<PaginaCliente />} />
        <Route path="gastos" element={<PaginaGastos />} />
        <Route
          path="verificacion"
          element={
            <PaginaPendiente
              titulo="Verificación"
              icono="check"
              etapa={4}
              frase="Aquí revisarás los comprobantes de pago y confirmarás los cobros por transferencia."
            />
          }
        />
        <Route
          path="reportes"
          element={
            <PaginaPendiente
              titulo="Reportes"
              icono="chart"
              etapa={7}
              frase="Aquí consultarás indicadores de tu cartera y exportarás tu información."
            />
          }
        />
        <Route
          path="configuracion"
          element={
            <PaginaPendiente
              titulo="Configuración"
              icono="lock"
              etapa={2}
              frase="Aquí definirás tus tasas, frecuencias y reglas de mora, a tu manera."
            />
          }
        />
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
