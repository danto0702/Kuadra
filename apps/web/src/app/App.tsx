import { Route, Routes } from 'react-router';
import { Shell } from './Shell';
import { PaginaRuta } from '../pages/PaginaRuta';
import { PaginaMas } from '../pages/PaginaMas';
import { PaginaPendiente } from '../pages/PaginaPendiente';
import { PaginaDisenio } from '../pages/PaginaDisenio';

export function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<PaginaRuta />} />
        <Route
          path="cobros"
          element={
            <PaginaPendiente
              titulo="Cobros"
              icono="money"
              etapa={3}
              frase="Aquí registrarás cada cobro en pocos toques, con o sin señal."
            />
          }
        />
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
        <Route
          path="clientes"
          element={
            <PaginaPendiente
              titulo="Clientes"
              icono="people"
              etapa={3}
              frase="Aquí verás la ficha de cada cliente, su historial y su saldo."
            />
          }
        />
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
