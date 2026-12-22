import type { Plan } from '@kuadra/dominio';
import { fechaCorta, pesosTxt } from '../datos/formato';

/** Total, interés y cada cuota con su fecha. */
export function PlanVista({ plan, titulo }: { plan: Plan; titulo: string }) {
  return (
    <section className="plan" aria-label={titulo}>
      <h3 className="plan__titulo">{titulo}</h3>
      <dl className="plan__totales">
        <div>
          <dt>Total a pagar</dt>
          <dd className="cifra" data-testid="plan-total">
            {pesosTxt(Number(plan.total))}
          </dd>
        </div>
        <div>
          <dt>Interés</dt>
          <dd className="cifra">{pesosTxt(Number(plan.interesTotal))}</dd>
        </div>
        <div>
          <dt>Cuotas</dt>
          <dd className="cifra">{plan.cuotas.length}</dd>
        </div>
      </dl>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="plan__tabla" tabIndex={0} role="group" aria-label="Cuotas del plan">
        <table>
          <thead>
            <tr>
              <th scope="col">Cuota</th>
              <th scope="col">Fecha</th>
              <th scope="col">Valor</th>
            </tr>
          </thead>
          <tbody>
            {plan.cuotas.map((c) => (
              <tr key={c.numero}>
                <td>{c.numero}</td>
                <td>{fechaCorta(c.vencimiento)}</td>
                <td className="cifra">{pesosTxt(Number(c.valor))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
