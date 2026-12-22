import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../app/contexto';
import { ErrorApi } from '../datos/api';
import { MOTIVOS_RECHAZO } from '../datos/decisiones';
import { pesosTxt } from '../datos/formato';
import type { PropuestaReintegro } from '../datos/tipos';
import { Boton, CampoTexto, Hoja, Icono } from '../ui';

export interface ReintegroConfirmado {
  reintegro?: number;
  motivo_sin_reintegro?: string;
}

function explicacion(p: PropuestaReintegro): string {
  if (p.reintegro === 0) {
    return 'El faltante de esa caja se justificó: el cobrador no puso este dinero, así que no hay movimiento en su cuenta.';
  }
  const faltante = p.faltante ?? 0;
  const propuesta = `Se propone un reintegro de ${pesosTxt(p.reintegro)} a su favor.`;
  if (faltante === 0) return `El cobrador entregó este dinero al cerrar. ${propuesta}`;
  if (p.tratamiento === 'descuento_cobrador') {
    return `El faltante de ${pesosTxt(faltante)} de esa caja se le descontó al cobrador. ${propuesta}`;
  }
  const justificado = p.justificado ?? 0;
  return justificado > 0
    ? `De este pago, ${pesosTxt(justificado)} están dentro del faltante justificado. ${propuesta}`
    : propuesta;
}

/**
 * Motivo del rechazo. Si es un digital a la cuenta del cobrador con la caja ya cerrada, muestra
 * además el reintegro que propone el servidor para que el administrador lo confirme.
 */
export function HojaRechazo({
  pagoId,
  consultarReintegro,
  onCerrar,
  onRechazar,
}: {
  pagoId: string;
  consultarReintegro: boolean;
  onCerrar(): void;
  onRechazar(motivo: string, confirmado: ReintegroConfirmado): void;
}) {
  const { api, contexto } = useApp();
  const [otro, setOtro] = useState(false);
  const [texto, setTexto] = useState('');
  const [error, setError] = useState(false);
  const [propuesta, setPropuesta] = useState<PropuestaReintegro | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const [sinMovimiento, setSinMovimiento] = useState(false);
  const [motivoSin, setMotivoSin] = useState('');

  useEffect(() => {
    if (!consultarReintegro) return;
    let vivo = true;
    api
      .rpc('proponer_reintegro', { p_pago_id: pagoId })
      .then((p) => vivo && setPropuesta(p as PropuestaReintegro))
      .catch(
        (err) =>
          vivo &&
          setFallo(
            err instanceof ErrorApi && err.estado === 0
              ? 'Sin conexión: este rechazo necesita internet para calcular el reintegro.'
              : 'No pudimos calcular el reintegro. Cierra e inténtalo de nuevo.',
          ),
      );
    return () => {
      vivo = false;
    };
  }, [api, pagoId, consultarReintegro]);

  const hayReintegro = !!propuesta && propuesta.reintegro > 0;
  const soloAdmin = hayReintegro && contexto?.rol !== 'admin';
  const bloqueado =
    consultarReintegro &&
    (!propuesta || soloAdmin || (hayReintegro && sinMovimiento && !motivoSin.trim()));

  const rechazar = useCallback(
    (motivo: string) => {
      if (bloqueado) return;
      onRechazar(
        motivo,
        !hayReintegro
          ? {}
          : sinMovimiento
            ? { reintegro: 0, motivo_sin_reintegro: motivoSin.trim() }
            : { reintegro: propuesta!.reintegro },
      );
    },
    [bloqueado, hayReintegro, sinMovimiento, motivoSin, propuesta, onRechazar],
  );

  useEffect(() => {
    if (otro) return;
    const oir = (e: KeyboardEvent) => {
      // Al escribir en un campo, los números no son atajos.
      const destino = e.target as HTMLElement;
      if (destino.closest?.('input:not([type="radio"]), textarea')) return;
      const motivo = MOTIVOS_RECHAZO[Number(e.key) - 1];
      if (motivo) rechazar(motivo);
      else if (e.key === '4') setOtro(true);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', oir);
    return () => window.removeEventListener('keydown', oir);
  }, [otro, rechazar]);

  return (
    <Hoja titulo="¿Por qué rechazas el pago?" onCerrar={onCerrar}>
      <p className="pagina__apoyo">El abono se revierte y el cliente vuelve a deber ese valor.</p>
      {consultarReintegro ? (
        <>
          <p className="banner" role="status">
            <Icono id="alert" />
            <span>
              La caja de ese día ya está cerrada.{' '}
              {fallo ?? (propuesta ? explicacion(propuesta) : 'Calculando el reintegro…')}
              {soloAdmin ? ' Este rechazo lo debe hacer un administrador.' : ''}
            </span>
          </p>
          {hayReintegro && !soloAdmin ? (
            <fieldset className="opciones">
              <legend className="campo__etiqueta">Reintegro al cobrador</legend>
              {(
                [
                  [false, `Registrar reintegro de ${pesosTxt(propuesta.reintegro)}`],
                  [true, 'Sin movimiento'],
                ] as const
              ).map(([valor, etiqueta]) => (
                <label
                  key={etiqueta}
                  className={`opcion ${sinMovimiento === valor ? 'opcion--activa' : ''}`}
                >
                  <input
                    type="radio"
                    name="reintegro"
                    checked={sinMovimiento === valor}
                    onChange={() => setSinMovimiento(valor)}
                  />
                  <span>{etiqueta}</span>
                </label>
              ))}
              {sinMovimiento ? (
                <CampoTexto
                  etiqueta="Por qué no se reintegra"
                  autoComplete="off"
                  maxLength={200}
                  value={motivoSin}
                  onChange={(e) => setMotivoSin(e.target.value)}
                />
              ) : null}
            </fieldset>
          ) : null}
        </>
      ) : null}
      <div className="hoja__acciones">
        {MOTIVOS_RECHAZO.map((m, i) => (
          <Boton key={m} variante="secundario" disabled={bloqueado} onClick={() => rechazar(m)}>
            {i + 1}. {m}
          </Boton>
        ))}
        <Boton
          variante="secundario"
          disabled={bloqueado}
          onClick={() => setOtro(true)}
          aria-expanded={otro}
        >
          4. Otro
        </Boton>
      </div>
      {otro ? (
        <form
          className="formulario"
          onSubmit={(e) => {
            e.preventDefault();
            if (texto.trim()) rechazar(texto.trim());
            else setError(true);
          }}
        >
          <label className="campo__etiqueta" htmlFor="motivo-otro">
            Escribe el motivo
          </label>
          <input
            id="motivo-otro"
            className="campo__entrada"
            value={texto}
            maxLength={200}
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            onChange={(e) => setTexto(e.target.value)}
          />
          {error ? (
            <p className="campo__error" role="alert">
              El motivo es obligatorio.
            </p>
          ) : null}
          <Boton type="submit" variante="peligro" disabled={bloqueado}>
            Rechazar
          </Boton>
        </form>
      ) : null}
    </Hoja>
  );
}
