import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/contexto';
import { useRuta } from '../app/useRuta';
import { FormGasto } from '../componentes/FormGasto';
import { pesosTxt } from '../datos/formato';
import { CATEGORIAS_GASTO, MENSAJE_CAJA_CERRADA, MENSAJE_PRECIERRE } from '../datos/operaciones';
import { Icono, Tarjeta } from '../ui';

const NOMBRE_CATEGORIA = new Map<string, string>(CATEGORIAS_GASTO);

export function PaginaGastos() {
  const { db } = useApp();
  const { caja, cargando } = useRuta();
  const gastos = useLiveQuery(() => db.gastos.orderBy('id').reverse().toArray(), [db]);

  return (
    <>
      <h1 className="pagina__titulo">Gastos</h1>
      {!cargando && !caja ? (
        <p className="banner" role="alert">
          <Icono id="alert" />
          <span>{MENSAJE_CAJA_CERRADA}</span>
        </p>
      ) : null}
      {caja?.estado === 'precerrada' ? (
        <p className="banner" role="status">
          <Icono id="lock" />
          <span>{MENSAJE_PRECIERRE}</span>
        </p>
      ) : null}
      <FormGasto />

      <Tarjeta className="ficha__bloque" aria-labelledby="gastos-lista" data-tour="gasto-lista">
        <h2 id="gastos-lista" className="mas__subtitulo">
          Gastos de este teléfono
        </h2>
        {(gastos ?? []).length === 0 ? (
          <p className="pagina__apoyo">Aún no has registrado gastos.</p>
        ) : (
          <ul className="ficha__lista">
            {(gastos ?? []).map((g) => (
              <li key={g.id} className="ficha__fila">
                <span>
                  {NOMBRE_CATEGORIA.get(g.categoria) ?? g.categoria}
                  {g.nota ? ` — ${g.nota}` : ''}
                  {g.foto_recibo_path ? ' · con foto' : ''}
                </span>
                <span className="cifra">{pesosTxt(g.monto)}</span>
                <span className="ficha__estado">
                  {g.estado === 'subido'
                    ? 'Enviado'
                    : g.estado === 'rechazado'
                      ? `Rechazado: ${g.mensaje ?? ''}`
                      : 'Sin enviar'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Tarjeta>
    </>
  );
}
