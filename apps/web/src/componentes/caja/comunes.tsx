import { ErrorApi } from '../../datos/api';
import { pesosTxt } from '../../datos/formato';
import type { CuentaCobrador, TerminosCajaServidor } from '../../datos/tipos';
import { Icono } from '../../ui';

export function mensajeError(err: unknown, porDefecto: string): string {
  if (err instanceof ErrorApi && err.estado === 0) {
    return 'Sin conexión: esta acción necesita internet.';
  }
  return err instanceof Error && err.message ? err.message : porDefecto;
}

/** Diferencia del arqueo: siempre color, icono y texto. */
export function Diferencia({ valor }: { valor: number }) {
  const [clase, icono, texto] =
    valor < 0
      ? ['falta', 'alert', `Faltan ${pesosTxt(-valor)}`]
      : valor > 0
        ? ['sobra', 'alert', `Sobran ${pesosTxt(valor)}`]
        : ['cuadra', 'check', 'Cuadrada'];
  return (
    <span className={`diferencia diferencia--${clase}`}>
      <Icono id={icono!} tamano={18} />
      <span>{texto}</span>
    </span>
  );
}

const TERMINOS: Array<[keyof TerminosCajaServidor, string, '+' | '−']> = [
  ['base_inicial', 'Base inicial', '+'],
  ['inyecciones', 'Inyecciones de efectivo', '+'],
  ['efectivo', 'Cobros en efectivo', '+'],
  ['digital_cobrador', 'Digital a cuenta del cobrador', '+'],
  ['desembolsos', 'Créditos entregados en efectivo', '−'],
  ['gastos_aprobados', 'Gastos aprobados', '−'],
  ['entregas_parciales', 'Entregas parciales recibidas', '−'],
];

export function Ecuacion({
  terminos,
  esperado,
}: {
  terminos: TerminosCajaServidor;
  esperado: number;
}) {
  return (
    <dl className="ecuacion">
      {TERMINOS.map(([clave, etiqueta, signo]) => (
        <div key={clave} className="ecuacion__fila">
          <dt>
            <span aria-hidden="true">{signo} </span>
            <span className="solo-lectores">{signo === '+' ? 'Suma ' : 'Resta '}</span>
            {etiqueta}
          </dt>
          <dd className="cifra">{pesosTxt(terminos[clave])}</dd>
        </div>
      ))}
      <div className="ecuacion__fila ecuacion__fila--total">
        <dt>Efectivo esperado</dt>
        <dd className="cifra" data-testid="esperado">
          {pesosTxt(esperado)}
        </dd>
      </div>
    </dl>
  );
}

export const ORIGEN_CUENTA: Record<CuentaCobrador['movimientos'][number]['origen'], string> = {
  faltante_arqueo: 'Faltante en arqueo',
  cargo_manual: 'Cargo manual',
  reintegro_rechazo_post_cierre: 'Reintegro por pago rechazado',
  abono_cobrador: 'Abono del cobrador',
  condonacion: 'Condonación',
};

export function MovimientosCuenta({ cuenta }: { cuenta: CuentaCobrador }) {
  return (
    <ul className="ficha__lista">
      {cuenta.movimientos.map((m) => (
        <li key={m.id} className="ficha__fila">
          <span>
            {ORIGEN_CUENTA[m.origen]} · {m.motivo}
          </span>
          <span className="cifra">
            {m.tipo === 'cargo' ? 'Cargo' : 'Abono'} {pesosTxt(m.monto)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Saldo positivo: el cobrador debe. Negativo: la empresa le debe. */
export function Saldo({ valor, yo = false }: { valor: number; yo?: boolean }) {
  return (
    <p>
      {valor < 0 ? (yo ? 'A tu favor' : 'A su favor') : yo ? 'Debes' : 'Debe'}{' '}
      <strong className="cifra">{pesosTxt(Math.abs(valor))}</strong>
    </p>
  );
}
