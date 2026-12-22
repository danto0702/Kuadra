import { useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { agruparSerie } from '@kuadra/dominio';
import type { DiaSerie, Granularidad, PuntoSerie } from '@kuadra/dominio';
import { fechaCorta, pesosTxt } from '../../datos/formato';
import { Boton } from '../../ui';

const TITULO: Record<Granularidad, string> = {
  dia: 'Recaudo diario',
  semana: 'Recaudo por semana',
  mes: 'Recaudo por mes',
};
const NOTA: Partial<Record<Granularidad, string>> = {
  semana: 'Agrupado por semana (lunes a domingo) porque el periodo tiene más de 31 días.',
  mes: 'Agrupado por mes porque el periodo tiene más de 180 días.',
};
const PASOS = 4;

function nombrePunto(p: PuntoSerie, g: Granularidad): string {
  if (g === 'dia') return fechaCorta(p.desde);
  return `${fechaCorta(p.desde)} a ${fechaCorta(p.hasta)}`;
}

/** Paso "redondo" (1, 2 o 5 por potencia de diez) para el eje. */
function pasoEje(maximo: number): number {
  const bruto = Math.max(1, Math.ceil(maximo / PASOS));
  const base = 10 ** Math.floor(Math.log10(bruto));
  return [1, 2, 5, 10].map((m) => m * base).find((v) => v >= bruto)!;
}

function corto(n: number): string {
  if (n >= 1_000_000) return `${String(n / 1_000_000).replace('.', ',')} M`;
  if (n >= 1000) return `${String(n / 1000).replace('.', ',')} mil`;
  return String(n);
}

export function GraficaRecaudo({ serie }: { serie: DiaSerie[] }) {
  const { granularidad, puntos } = agruparSerie(serie);
  const [activo, setActivo] = useState<number | null>(null);
  const [tabla, setTabla] = useState(false);
  const paso = pasoEje(Math.max(1, ...puntos.map((p) => Math.max(p.recaudado, p.esperado))));
  const tope = paso * PASOS;
  const n = puntos.length;
  const i = activo === null ? null : Math.min(activo, n - 1);
  const punto = i === null ? null : puntos[i]!;
  const texto = (p: PuntoSerie) =>
    `${nombrePunto(p, granularidad)}: recaudado ${pesosTxt(p.recaudado)}, esperado ${pesosTxt(p.esperado)}`;

  function apuntar(e: PointerEvent<HTMLDivElement>) {
    const caja = e.currentTarget.getBoundingClientRect();
    if (!caja.width) return;
    const k = Math.floor(((e.clientX - caja.left) / caja.width) * n);
    setActivo(Math.max(0, Math.min(n - 1, k)));
  }

  function teclear(e: KeyboardEvent<HTMLDivElement>) {
    const actual = i ?? n - 1;
    const destino: Record<string, number | null> = {
      ArrowLeft: Math.max(0, actual - 1),
      ArrowDown: Math.max(0, actual - 1),
      ArrowRight: Math.min(n - 1, actual + 1),
      ArrowUp: Math.min(n - 1, actual + 1),
      Home: 0,
      End: n - 1,
      Escape: null,
    };
    if (!(e.key in destino)) return;
    e.preventDefault();
    setActivo(destino[e.key]!);
  }

  if (n === 0) {
    return <p className="pagina__apoyo">Este periodo todavía no ha empezado: no hay recaudo.</p>;
  }

  const marcas = [...new Set([0, Math.floor((n - 1) / 2), n - 1])];

  return (
    <div className="grafica">
      <h3 className="reportes__subsubtitulo">{TITULO[granularidad]}</h3>
      {NOTA[granularidad] ? <p className="pagina__apoyo">{NOTA[granularidad]}</p> : null}
      <ul className="leyenda" aria-label="Convenciones">
        <li>
          <span className="leyenda__barra" aria-hidden="true" /> Recaudado
        </li>
        <li>
          <span className="leyenda__linea" aria-hidden="true" /> Esperado
        </li>
      </ul>
      {tabla ? (
        <div className="tabla-contenedor">
          <table className="tabla tabla--serie">
            <caption className="solo-lectores">{TITULO[granularidad]}</caption>
            <thead>
              <tr>
                <th scope="col">Fecha</th>
                <th scope="col">Recaudado</th>
                <th scope="col">Esperado</th>
              </tr>
            </thead>
            <tbody>
              {puntos.map((p) => (
                <tr key={p.desde}>
                  <th scope="row">{nombrePunto(p, granularidad)}</th>
                  <td>{pesosTxt(p.recaudado)}</td>
                  <td>{pesosTxt(p.esperado)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grafica__marco">
          <div className="grafica__eje" aria-hidden="true">
            {Array.from({ length: PASOS + 1 }, (_, k) => (
              <span key={k} style={{ bottom: `${(k / PASOS) * 100}%` }}>
                {corto(paso * k)}
              </span>
            ))}
          </div>
          {/* Un solo control: se apunta con el dedo o el mouse y se recorre con las flechas. */}
          <div
            className="grafica__area"
            role="slider"
            tabIndex={0}
            aria-label={`${TITULO[granularidad]}. Usa las flechas para recorrer las columnas.`}
            aria-valuemin={1}
            aria-valuemax={n}
            aria-valuenow={(i ?? n - 1) + 1}
            aria-valuetext={texto(puntos[i ?? n - 1]!)}
            onPointerMove={apuntar}
            onPointerDown={apuntar}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse') setActivo(null);
            }}
            onKeyDown={teclear}
            onFocus={() => setActivo((a) => a ?? n - 1)}
            onBlur={() => setActivo(null)}
          >
            {Array.from({ length: PASOS + 1 }, (_, k) => (
              <span
                key={k}
                className="grafica__rejilla"
                style={{ bottom: `${(k / PASOS) * 100}%` }}
              />
            ))}
            <div className="grafica__columnas">
              {puntos.map((p, k) => (
                <div
                  key={p.desde}
                  className={`grafica__columna ${k === i ? 'grafica__columna--activa' : ''}`}
                >
                  {p.recaudado > 0 ? (
                    <span
                      className="grafica__barra"
                      style={{ height: `${(p.recaudado / tope) * 100}%` }}
                    />
                  ) : null}
                  {p.esperado > 0 ? (
                    <span
                      className="grafica__esperado"
                      style={{ bottom: `${(p.esperado / tope) * 100}%` }}
                    />
                  ) : null}
                </div>
              ))}
            </div>
            {punto && i !== null ? (
              <div
                className="grafica__globo"
                aria-hidden="true"
                style={{
                  left: `${((i + 0.5) / n) * 100}%`,
                  transform: `translateX(-${((i + 0.5) / n) * 100}%)`,
                }}
              >
                <strong>{nombrePunto(punto, granularidad)}</strong>
                <span>Recaudado {pesosTxt(punto.recaudado)}</span>
                <span>Esperado {pesosTxt(punto.esperado)}</span>
              </div>
            ) : null}
          </div>
          <div className="grafica__fechas" aria-hidden="true">
            {marcas.map((k) => (
              <span key={k}>{fechaCorta(puntos[k]!.desde)}</span>
            ))}
          </div>
        </div>
      )}
      <Boton variante="secundario" aria-pressed={tabla} onClick={() => setTabla((t) => !t)}>
        {tabla ? 'Ver como gráfica' : 'Ver como tabla'}
      </Boton>
    </div>
  );
}
