import { fechaCorta, pesosTxt } from '../../datos/formato';
import { porRutaALaSemana } from '../../datos/plataforma';
import type { Plan, Precio } from '../../datos/plataforma';
import type { Ciclo } from '../../datos/suscripcion';
import { plural } from '../../datos/suscripcion';

export function TarjetasPlanes({
  planes,
  elegido,
  actual,
  onElegir,
}: {
  planes: Plan[];
  elegido: string;
  actual: string | null;
  onElegir(codigo: string): void;
}) {
  return (
    <ul className="planes" aria-label="Planes disponibles">
      {planes.map((p) => (
        <li key={p.codigo}>
          <label className={`planes__tarjeta ${p.codigo === elegido ? 'planes__tarjeta--si' : ''}`}>
            <span className="planes__cabeza">
              <input
                type="radio"
                name="plan"
                checked={p.codigo === elegido}
                onChange={() => onElegir(p.codigo)}
              />
              <span className="planes__nombre">{p.nombre}</span>
              {p.codigo === actual ? (
                <span className="planes__marca">Tu plan</span>
              ) : p.recomendado ? (
                <span className="planes__marca">Recomendado</span>
              ) : null}
            </span>
            <span className="planes__precio">
              <strong className="cifra">{pesosTxt(p.precio_mensual)}</strong> al mes
            </span>
            <span>o {pesosTxt(p.precio_anual)} al año</span>
            <span className="planes__dato">
              Cerca de {pesosTxt(porRutaALaSemana(p.precio_mensual, p.rutas_incluidas))} por ruta a
              la semana
            </span>
            <span>{plural(p.rutas_incluidas, 'ruta activa', 'rutas activas')}</span>
            {p.precio_ruta_adicional !== null ? (
              <span>Ruta adicional: {pesosTxt(p.precio_ruta_adicional)} al mes</span>
            ) : null}
            {p.soporte_prioritario ? <span>Soporte prioritario</span> : null}
            {p.ayuda_inicial ? <span>Ayuda con la carga inicial</span> : null}
          </label>
        </li>
      ))}
    </ul>
  );
}

export function DesglosePrecio({
  precio,
  plan,
  ciclo,
  adicionales,
}: {
  precio: Precio;
  plan: Plan;
  ciclo: Ciclo;
  adicionales: number;
}) {
  return (
    <div data-testid="desglose">
      <dl className="desglose">
        <div>
          <dt>
            Plan {plan.nombre} ({ciclo}){precio.pactado ? ', precio pactado' : ''}
          </dt>
          <dd className="cifra">{pesosTxt(precio.base)}</dd>
        </div>
        {adicionales > 0 ? (
          <div>
            <dt>{plural(adicionales, 'ruta adicional', 'rutas adicionales')}</dt>
            <dd className="cifra">{pesosTxt(precio.adicionales)}</dd>
          </div>
        ) : null}
        {precio.credito > 0 ? (
          <div>
            <dt>Crédito por lo que no has usado</dt>
            <dd className="cifra">- {pesosTxt(precio.credito)}</dd>
          </div>
        ) : null}
        <div className="desglose__total">
          <dt>Total a pagar</dt>
          <dd className="cifra" data-testid="total-plan">
            {pesosTxt(precio.total)}
          </dd>
        </div>
      </dl>
      <p className="pagina__apoyo">
        Periodo del {fechaCorta(precio.desde)} al {fechaCorta(precio.hasta)}. Más IVA, si aplica. No
        se renueva solo.
      </p>
    </div>
  );
}
