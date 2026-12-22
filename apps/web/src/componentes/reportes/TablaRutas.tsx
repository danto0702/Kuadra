import { useState } from 'react';
import { porcentajeBp, razonBp } from '@kuadra/dominio';
import { useEscritorio } from '../../app/useEscritorio';
import { pesosTxt } from '../../datos/formato';
import type { FilaRutaReporte } from '../../datos/reportes';

type Campo = 'recaudado' | 'efectividad' | 'mora';

const NOMBRE_CAMPO: Record<Campo, string> = {
  recaudado: 'Recaudado',
  efectividad: 'Efectividad',
  mora: 'En mora',
};

const valorDe = (r: FilaRutaReporte, c: Campo): number =>
  c === 'recaudado' ? r.recaudado : c === 'mora' ? r.saldo_mora : (r.efectividad_bp ?? -1);

const mora = (r: FilaRutaReporte) =>
  `${pesosTxt(r.saldo_mora)}${r.saldo ? ` (${porcentajeBp(razonBp(r.saldo_mora, r.saldo)).replace(' %', '\u00a0%')})` : ''}`;

export function TablaRutas({ rutas }: { rutas: FilaRutaReporte[] }) {
  const escritorio = useEscritorio();
  const [campo, setCampo] = useState<Campo>('recaudado');
  const [descendente, setDescendente] = useState(true);
  const filas = [...rutas].sort(
    (a, b) =>
      (valorDe(a, campo) - valorDe(b, campo)) * (descendente ? -1 : 1) ||
      a.nombre.localeCompare(b.nombre, 'es'),
  );

  function ordenar(c: Campo) {
    if (c === campo) setDescendente((d) => !d);
    else {
      setCampo(c);
      setDescendente(true);
    }
  }

  if (rutas.length === 0) return <p className="pagina__apoyo">No hay rutas para mostrar.</p>;

  if (!escritorio) {
    return (
      <>
        <div className="campo">
          <label className="campo__etiqueta" htmlFor="orden-rutas">
            Ordenar por
          </label>
          <select
            id="orden-rutas"
            className="campo__entrada"
            value={campo}
            onChange={(e) => {
              setCampo(e.target.value as Campo);
              setDescendente(true);
            }}
          >
            {(Object.keys(NOMBRE_CAMPO) as Campo[]).map((c) => (
              <option key={c} value={c}>
                {NOMBRE_CAMPO[c]}
              </option>
            ))}
          </select>
          <span className="campo__ayuda">De mayor a menor.</span>
        </div>
        <ul className="rutas-tarjetas">
          {filas.map((r) => (
            <li key={r.ruta_id} className="rutas-tarjeta">
              <h3 className="reportes__subsubtitulo">{r.nombre}</h3>
              <p className="pagina__apoyo">{r.cobrador ?? 'Sin cobrador'}</p>
              <dl className="datos">
                <dt>Recaudado</dt>
                <dd>{pesosTxt(r.recaudado)}</dd>
                <dt>Esperado</dt>
                <dd>{pesosTxt(r.esperado)}</dd>
                <dt>Efectividad</dt>
                <dd>{porcentajeBp(r.efectividad_bp)}</dd>
                <dt>Resultado estimado</dt>
                <dd>{pesosTxt(r.resultado)}</dd>
                <dt>Saldo por cobrar</dt>
                <dd>{pesosTxt(r.saldo)}</dd>
                <dt>En mora</dt>
                <dd>{mora(r)}</dd>
              </dl>
            </li>
          ))}
        </ul>
      </>
    );
  }

  const cabeza = (c: Campo) => (
    <th
      scope="col"
      aria-sort={campo === c ? (descendente ? 'descending' : 'ascending') : undefined}
    >
      <button type="button" className="tabla__orden" onClick={() => ordenar(c)}>
        {NOMBRE_CAMPO[c]}
        <span aria-hidden="true">{campo === c ? (descendente ? ' ↓' : ' ↑') : ' ↕'}</span>
      </button>
    </th>
  );

  return (
    <div className="tabla-contenedor">
      <table className="tabla">
        <caption className="solo-lectores">Resultados por ruta</caption>
        <thead>
          <tr>
            <th scope="col">Ruta</th>
            {cabeza('recaudado')}
            <th scope="col">Esperado</th>
            {cabeza('efectividad')}
            <th scope="col">Resultado estimado</th>
            <th scope="col">Saldo por cobrar</th>
            {cabeza('mora')}
          </tr>
        </thead>
        <tbody>
          {filas.map((r) => (
            <tr key={r.ruta_id}>
              <th scope="row">
                {r.nombre}
                <span className="tabla__apoyo">{r.cobrador ?? 'Sin cobrador'}</span>
              </th>
              <td>{pesosTxt(r.recaudado)}</td>
              <td>{pesosTxt(r.esperado)}</td>
              <td>{porcentajeBp(r.efectividad_bp)}</td>
              <td>{pesosTxt(r.resultado)}</td>
              <td>{pesosTxt(r.saldo)}</td>
              <td>{mora(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
