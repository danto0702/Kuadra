import { pesosTxt } from '../../datos/formato';
import type { Indicadores, RangoAgingReporte } from '../../datos/reportes';
import { ETIQUETA_AGING } from '../../datos/textos';

/** Rampa ordinal validada: de al día a más de 30 días. */
const COLOR: Record<RangoAgingReporte, string> = {
  al_dia: '#e0a800',
  '1_7': '#c08c00',
  '8_15': '#9c6f00',
  '16_30': '#765200',
  mas_30: '#4f3600',
};

export function Envejecimiento({ aging }: { aging: Indicadores['cartera']['aging'] }) {
  const maximo = Math.max(1, ...aging.map((a) => a.saldo));
  return (
    <ul className="aging">
      {aging.map((a) => (
        <li key={a.rango} className="aging__fila">
          <span className="aging__nombre">{ETIQUETA_AGING[a.rango]}</span>
          <span className="aging__valor cifra">
            {pesosTxt(a.saldo)} · {a.creditos} {a.creditos === 1 ? 'crédito' : 'créditos'}
          </span>
          <span className="aging__pista" aria-hidden="true">
            {a.saldo > 0 ? (
              <span
                className="aging__barra"
                style={{ width: `${(a.saldo / maximo) * 100}%`, background: COLOR[a.rango] }}
              />
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}
