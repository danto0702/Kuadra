import { MENSAJE_PRECIERRE } from '../datos/operaciones';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { HojaCobro } from '../componentes/HojaCobro';
import { useApp } from '../app/contexto';
import { useRuta } from '../app/useRuta';
import { fechaCorta, pesosTxt } from '../datos/formato';
import { MENSAJE_CAJA_CERRADA } from '../datos/operaciones';
import { filtrarFilas } from '../datos/ruta';
import type { FilaRuta } from '../datos/ruta';
import { Boton, Icono, InsigniaEstado } from '../ui';

const PAGINA = 60;

export function nombreCliente(f: FilaRuta): string {
  return f.cliente.apodo || f.cliente.nombre;
}

export function FilaCliente({
  fila,
  puedeCobrar,
  onCobrar,
}: {
  fila: FilaRuta;
  puedeCobrar: boolean;
  onCobrar(f: FilaRuta): void;
}) {
  const nombre = nombreCliente(fila);
  const cuota = fila.cuotaACobrar;
  return (
    <li className="ruta__fila">
      <div className="ruta__datos">
        <h2 className="ruta__nombre">
          <Link to={`/clientes/${fila.cliente.id}`} className="ruta__enlace">
            {nombre}
          </Link>
        </h2>
        {fila.cliente.apodo ? <p className="ruta__persona">{fila.cliente.nombre}</p> : null}
        {fila.credito && cuota ? (
          <p className="ruta__cuota">
            {fila.porCobrarHoy
              ? 'Cuota de hoy'
              : `Próxima cuota (${fechaCorta(cuota.vencimiento)})`}{' '}
            <strong className="cifra">{pesosTxt(cuota.saldo)}</strong>
            {' · '}Saldo <strong className="cifra">{pesosTxt(fila.saldoTotal)}</strong>
            {fila.diasMora > 0 ? (
              <>
                {' · '}
                <span className="ruta__mora">
                  {fila.diasMora} {fila.diasMora === 1 ? 'día' : 'días'} de mora
                </span>
              </>
            ) : null}
          </p>
        ) : (
          <p className="ruta__cuota">
            {fila.credito ? 'Sin saldo pendiente' : 'Sin crédito activo'}
          </p>
        )}
      </div>
      {fila.estado ? <InsigniaEstado estado={fila.estado} /> : null}
      {fila.credito && fila.saldoTotal > 0 ? (
        <Boton
          variante={fila.porCobrarHoy ? 'primario' : 'secundario'}
          icono="money"
          disabled={!puedeCobrar}
          aria-label={`Cobrar a ${nombre}`}
          onClick={() => onCobrar(fila)}
        >
          Cobrar
        </Boton>
      ) : null}
    </li>
  );
}

export function PaginaRuta() {
  const { contexto, sync } = useApp();
  const { filas, resumen, caja, cargando } = useRuta();
  const [consulta, setConsulta] = useState('');
  const [limite, setLimite] = useState(PAGINA);
  const [cobrando, setCobrando] = useState<FilaRuta | null>(null);
  const [sincronizando, setSincronizando] = useState(false);

  const visibles = useMemo(() => filtrarFilas(filas, consulta), [filas, consulta]);
  const mostradas = visibles.slice(0, limite);
  const avance =
    resumen.esperado > 0
      ? Math.min(100, Math.round((resumen.cobrado / resumen.esperado) * 100))
      : 0;

  async function sincronizar() {
    setSincronizando(true);
    try {
      await sync.sincronizar({ forzar: true, descargar: true });
    } finally {
      setSincronizando(false);
    }
  }

  return (
    <>
      <div className="ruta__cabeza">
        <div>
          <h1 className="pagina__titulo">Ruta</h1>
          <p className="pagina__apoyo">{contexto?.ruta_nombre}</p>
        </div>
        <div className="ruta__estado">
          <Boton
            variante="secundario"
            icono="sync"
            cargando={sincronizando}
            onClick={() => void sincronizar()}
          >
            Sincronizar
          </Boton>
        </div>
      </div>

      {caja?.estado === 'precerrada' ? (
        <p className="banner" role="status">
          <Icono id="lock" />
          <span>{MENSAJE_PRECIERRE}</span>
        </p>
      ) : null}
      {!cargando && !caja ? (
        <p className="banner" role="alert">
          <Icono id="alert" />
          <span>{MENSAJE_CAJA_CERRADA}</span>
        </p>
      ) : null}

      <section className="avance" aria-label="Avance del día">
        <p>
          Cobrado hoy <strong className="cifra">{pesosTxt(resumen.cobrado)}</strong> de{' '}
          <strong className="cifra">{pesosTxt(resumen.esperado)}</strong> esperado
        </p>
        <progress
          max={Math.max(resumen.esperado, 1)}
          value={resumen.cobrado}
          aria-label="Cobrado frente a lo esperado"
        />
        <p className="pagina__apoyo">
          {resumen.porCobrar}{' '}
          {resumen.porCobrar === 1 ? 'cliente por cobrar hoy' : 'clientes por cobrar hoy'} ({avance}{' '}
          %)
        </p>
      </section>

      <div className="busqueda">
        <label htmlFor="buscar" className="campo__etiqueta">
          Buscar cliente
        </label>
        <input
          id="buscar"
          type="search"
          className="campo__entrada"
          placeholder="Nombre, apodo o documento"
          value={consulta}
          onChange={(e) => {
            setConsulta(e.target.value);
            setLimite(PAGINA);
          }}
          autoComplete="off"
        />
      </div>

      {cargando ? <p className="pagina__apoyo">Cargando tu ruta…</p> : null}
      {!cargando && filas.length === 0 ? (
        <p className="pagina__apoyo">Tu ruta aún no tiene clientes.</p>
      ) : null}
      {!cargando && filas.length > 0 && visibles.length === 0 ? (
        <p className="pagina__apoyo" role="status">
          Nadie coincide con “{consulta}”.
        </p>
      ) : null}

      <ul className="ruta">
        {mostradas.map((f) => (
          <FilaCliente
            key={f.cliente.id}
            fila={f}
            puedeCobrar={caja !== null && caja.estado !== 'precerrada'}
            onCobrar={setCobrando}
          />
        ))}
      </ul>
      {visibles.length > mostradas.length ? (
        <Boton variante="secundario" onClick={() => setLimite((l) => l + PAGINA)}>
          Mostrar más ({visibles.length - mostradas.length})
        </Boton>
      ) : null}

      {cobrando ? <HojaCobro fila={cobrando} onCerrar={() => setCobrando(null)} /> : null}
    </>
  );
}
