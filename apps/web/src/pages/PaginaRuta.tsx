import { pesos } from '@kuadra/dominio';
import type { Pesos } from '@kuadra/dominio';
import { Boton, CifraPesos, Icono, InsigniaEstado } from '../ui';
import type { EstadoCobro } from '../ui';

interface ClienteDemo {
  id: string;
  negocio: string;
  cuota: Pesos;
  estado: EstadoCobro;
}

// DATOS FICTICIOS de demostración: no corresponden a personas ni negocios reales.
const CLIENTES_DEMO: ClienteDemo[] = [
  { id: 'd1', negocio: 'Tienda La Esquina', cuota: pesos(25000), estado: 'por-verificar' },
  { id: 'd2', negocio: 'Peluquería Estilo', cuota: pesos(40000), estado: 'cobrado' },
  { id: 'd3', negocio: 'Frutas Don Jairo', cuota: pesos(18000), estado: 'mora' },
  { id: 'd4', negocio: 'Miscelánea El Vecino', cuota: pesos(32500), estado: 'parcial' },
  { id: 'd5', negocio: 'Panadería Aurora', cuota: pesos(21000), estado: 'por-verificar' },
];

export function PaginaRuta() {
  return (
    <>
      <h1 className="pagina__titulo">Ruta</h1>
      <p className="banner" role="note">
        <Icono id="alert" />
        <span>Datos de demostración ficticios</span>
      </p>
      <p className="pagina__apoyo">
        Así se verá tu ruta del día. El cobro real llega en la etapa 3.
      </p>
      <ul className="ruta">
        {CLIENTES_DEMO.map((c) => (
          <li key={c.id} className="ruta__fila">
            <div className="ruta__datos">
              <h2 className="ruta__nombre">{c.negocio}</h2>
              <p className="ruta__cuota">
                Cuota <CifraPesos valor={c.cuota} />
              </p>
            </div>
            <InsigniaEstado estado={c.estado} />
            <Boton
              variante="primario"
              disabled
              icono="money"
              aria-label={`Cobrar a ${c.negocio} (aún no disponible)`}
            >
              Cobrar
            </Boton>
          </li>
        ))}
      </ul>
    </>
  );
}
