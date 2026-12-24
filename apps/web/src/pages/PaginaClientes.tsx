import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { HojaCobro } from '../componentes/HojaCobro';
import { useRuta } from '../app/useRuta';
import { filtrarFilas } from '../datos/ruta';
import type { FilaRuta } from '../datos/ruta';
import { Boton } from '../ui';
import { FilaCliente } from './PaginaRuta';
import { useSuscripcion } from '../app/useSuscripcion';

export function PaginaClientes() {
  const { soloLectura } = useSuscripcion();
  const { filas, caja, cargando } = useRuta();
  const movido = (useLocation().state as { movido?: string } | null)?.movido;
  const [consulta, setConsulta] = useState('');
  const [cobrando, setCobrando] = useState<FilaRuta | null>(null);
  const visibles = useMemo(() => filtrarFilas(filas, consulta), [filas, consulta]);
  return (
    <>
      <div className="ruta__cabeza">
        <h1 className="pagina__titulo">Clientes</h1>
        {soloLectura ? (
          <Boton disabled data-tour="clientes-nuevo">
            Nuevo cliente
          </Boton>
        ) : (
          <Link to="/clientes/nuevo" className="boton boton--primario" data-tour="clientes-nuevo">
            Nuevo cliente
          </Link>
        )}
      </div>
      {movido ? (
        <p className="banner" role="status">
          <span>{movido}</span>
        </p>
      ) : null}
      <div className="busqueda" data-tour="clientes-buscar">
        <label htmlFor="buscar-clientes" className="campo__etiqueta">
          Buscar cliente
        </label>
        <input
          id="buscar-clientes"
          type="search"
          className="campo__entrada"
          placeholder="Nombre, apodo o documento"
          value={consulta}
          onChange={(e) => setConsulta(e.target.value)}
          autoComplete="off"
        />
      </div>
      {cargando ? <p className="pagina__apoyo">Cargando…</p> : null}
      <p className="pagina__apoyo" role="status">
        {visibles.length} {visibles.length === 1 ? 'cliente' : 'clientes'}
      </p>
      <ul className="ruta">
        {visibles.slice(0, 100).map((f) => (
          <FilaCliente
            key={f.cliente.id}
            fila={f}
            puedeCobrar={caja !== null}
            onCobrar={setCobrando}
          />
        ))}
      </ul>
      {visibles.length > 100 ? (
        <p className="pagina__apoyo">
          Escribe en el buscador para ver los {visibles.length - 100} restantes.
        </p>
      ) : null}
      {cobrando ? <HojaCobro fila={cobrando} onCerrar={() => setCobrando(null)} /> : null}
      <Boton variante="fantasma" onClick={() => setConsulta('')} disabled={!consulta}>
        Limpiar búsqueda
      </Boton>
    </>
  );
}
