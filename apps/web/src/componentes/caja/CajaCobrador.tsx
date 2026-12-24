import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp, useConfig } from '../../app/contexto';
import { useRuta } from '../../app/useRuta';
import { cajaLocal } from '../../datos/caja';
import { aEntero, fechaCorta, pesosTxt } from '../../datos/formato';
import {
  MENSAJE_CAJA_CERRADA,
  MENSAJE_PRECIERRE,
  precerrarCaja,
  registrarEntrega,
} from '../../datos/operaciones';
import type { CajaCerrada, CuentaCobrador, SesionCajaServidor } from '../../datos/tipos';
import { Boton, CampoTexto, CifraPesos, Hoja, Icono, Tarjeta, TecladoNumerico } from '../../ui';
import { pesos } from '@kuadra/dominio';
import { Diferencia, Ecuacion, MovimientosCuenta, Saldo } from './comunes';
import { esDeMapa } from '../../datos/tipos';
import { useSuscripcion } from '../../app/useSuscripcion';

/** La caja del cobrador: todo funciona sin señal con lo guardado en el teléfono. */
export function CajaCobrador() {
  const { db, sync } = useApp();
  const { caja, cargando } = useRuta();
  const cerrada = useLiveQuery(() => db.leerMeta<CajaCerrada | null>('sesion_cerrada'), [db]);

  useEffect(() => {
    void sync.sincronizar({ descargar: true });
  }, [sync]);

  return (
    <>
      <h1 className="pagina__titulo">Caja</h1>
      {cargando ? <p className="pagina__apoyo">Cargando…</p> : null}
      {!cargando && !caja ? (
        <>
          <p className="banner" role="alert">
            <Icono id="alert" />
            <span>{MENSAJE_CAJA_CERRADA}</span>
          </p>
          {cerrada ? (
            <Tarjeta className="ficha__bloque" aria-labelledby="caja-cerrada">
              <h2 id="caja-cerrada" className="mas__subtitulo">
                Caja del {fechaCorta(cerrada.fecha)} cerrada
              </h2>
              <p>
                Efectivo esperado <CifraPesos valor={pesos(cerrada.esperado)} />, recibido{' '}
                <CifraPesos valor={pesos(cerrada.contado)} />.
              </p>
              <p>
                <Diferencia valor={cerrada.diferencia} />
              </p>
            </Tarjeta>
          ) : null}
        </>
      ) : null}
      {caja ? <CajaAbierta caja={caja} /> : null}
      <MiCuenta />
    </>
  );
}

function CajaAbierta({ caja }: { caja: SesionCajaServidor }) {
  const { db, entorno, sync } = useApp();
  const config = useConfig();
  const { soloLectura } = useSuscripcion();
  const ciego = caja.arqueo_ciego ?? config.arqueo_ciego === true;
  const datos = useLiveQuery(() => cajaLocal(db, caja), [db, caja]);
  const porEnviar = useLiveQuery(
    () =>
      db.outbox
        .where('estado')
        .equals('pendiente')
        .filter((i) => !esDeMapa(i.tabla))
        .count(),
    [db],
    0,
  );
  const precierreSinEnviar = useLiveQuery(
    async () =>
      (await db.outbox.where('tabla').equals('precierre').toArray()).some(
        (i) => i.estado === 'pendiente',
      ),
    [db],
    false,
  );
  const [monto, setMonto] = useState('');
  const [nota, setNota] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [precerrando, setPrecerrando] = useState(false);
  const precerrada = caja.estado === 'precerrada';

  async function entregar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await registrarEntrega(entorno, { monto: aEntero(monto), nota });
      setMonto('');
      setNota('');
      setAviso('Entrega registrada. Resta de tu caja cuando confirmen que la recibieron.');
      void sync.sincronizar({ forzar: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos registrar la entrega.');
    }
  }

  return (
    <>
      <p className="pagina__apoyo">
        Jornada del {fechaCorta(caja.fecha)} ·{' '}
        <strong>{precerrada ? 'En precierre' : 'Abierta'}</strong>
      </p>
      {precerrada ? (
        <div className="banner" role="status">
          <Icono id="lock" />
          <span>
            {MENSAJE_PRECIERRE} Declaraste{' '}
            <strong className="cifra">{pesosTxt(caja.efectivo_declarado ?? 0)}</strong>.{' '}
            {precierreSinEnviar
              ? 'Se enviará cuando haya señal.'
              : 'Ya se envió: entrega el efectivo para que cierren tu caja.'}
          </span>
        </div>
      ) : null}

      <Tarjeta className="ficha__bloque" aria-labelledby="caja-ecuacion" data-tour="caja-efectivo">
        <h2 id="caja-ecuacion" className="mas__subtitulo">
          Tu efectivo
        </h2>
        {ciego ? (
          <p className="pagina__apoyo">
            Arqueo ciego: cuenta tu efectivo y decláralo. El sistema no muestra cuánto espera hasta
            que se cierre la caja.
          </p>
        ) : datos ? (
          <>
            <Ecuacion terminos={datos.ecuacion} esperado={datos.ecuacion.esperado} />
            {porEnviar > 0 ? (
              <p className="pagina__apoyo">Incluye lo que aún falta por enviar.</p>
            ) : null}
          </>
        ) : null}
      </Tarjeta>

      <Tarjeta className="ficha__bloque" aria-labelledby="caja-entregas">
        <h2 id="caja-entregas" className="mas__subtitulo">
          Entregas parciales
        </h2>
        {(datos?.entregas.length ?? 0) === 0 ? (
          <p className="pagina__apoyo">No has entregado efectivo durante la jornada.</p>
        ) : (
          <ul className="ficha__lista">
            {datos!.entregas.map((m) => (
              <li key={m.id} className="ficha__fila">
                <span>Entrega{m.nota ? ` · ${m.nota}` : ''}</span>
                <span className="cifra">{pesosTxt(m.monto)}</span>
                <span className="ficha__estado">
                  {m.estado === 'pendiente'
                    ? 'Sin enviar'
                    : m.estado_confirmacion === 'confirmado'
                      ? 'Recibida'
                      : m.estado_confirmacion === 'rechazado'
                        ? `No recibida: ${m.motivo_rechazo ?? ''}`
                        : 'Por confirmar'}
                </span>
              </li>
            ))}
          </ul>
        )}
        {precerrada ? null : (
          <form className="formulario" onSubmit={(e) => void entregar(e)} noValidate>
            <CampoTexto
              etiqueta="Valor de la entrega en pesos"
              inputMode="numeric"
              autoComplete="off"
              value={monto}
              onChange={(e) => setMonto(e.target.value.replace(/\D/g, ''))}
              ayuda={monto ? pesosTxt(aEntero(monto)) : undefined}
            />
            <CampoTexto
              etiqueta="Nota de la entrega (opcional)"
              autoComplete="off"
              value={nota}
              onChange={(e) => setNota(e.target.value)}
            />
            <Boton type="submit" variante="secundario" disabled={soloLectura}>
              Registrar entrega
            </Boton>
          </form>
        )}
        {error ? (
          <p className="campo__error" role="alert">
            {error}
          </p>
        ) : null}
        {aviso ? (
          <p className="pagina__apoyo" role="status">
            {aviso}
          </p>
        ) : null}
      </Tarjeta>

      {precerrada ? null : (
        <Boton
          disabled={soloLectura}
          onClick={() => setPrecerrando(true)}
          data-tour="caja-precierre"
        >
          Precerrar caja
        </Boton>
      )}
      {precerrando ? <HojaPrecierre onCerrar={() => setPrecerrando(false)} /> : null}
    </>
  );
}

function HojaPrecierre({ onCerrar }: { onCerrar(): void }) {
  const { entorno, sync } = useApp();
  const [buffer, setBuffer] = useState('');
  const [confirmar, setConfirmar] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const valor = aEntero(buffer);
  const continuar = useCallback(() => {
    if (buffer) setConfirmar(true);
  }, [buffer]);

  async function precerrar() {
    setGuardando(true);
    setError(null);
    try {
      await precerrarCaja(entorno, valor);
      void sync.sincronizar({ forzar: true });
      onCerrar();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos guardar el precierre.');
      setGuardando(false);
    }
  }

  return (
    <Hoja titulo="Precerrar caja" onCerrar={onCerrar}>
      <p className="pagina__apoyo">
        {confirmar
          ? 'Vas a declarar este efectivo. Después no podrás registrar cobros, gastos ni entregas en esta jornada.'
          : 'Cuenta el efectivo que vas a entregar y escríbelo.'}
      </p>
      <p className="cobro__monto cobro__monto--edicion" aria-live="polite" data-testid="declarado">
        <CifraPesos valor={pesos(valor)} />
      </p>
      {confirmar ? (
        <div className="hoja__acciones">
          <Boton cargando={guardando} onClick={() => void precerrar()}>
            Confirmar precierre
          </Boton>
          <Boton variante="secundario" onClick={() => setConfirmar(false)}>
            Corregir
          </Boton>
        </div>
      ) : (
        <>
          <TecladoNumerico
            onDigito={(d) => setBuffer((b) => (b.length < 10 ? b + d : b).replace(/^0+(?=\d)/, ''))}
            onBorrar={() => setBuffer((b) => b.slice(0, -1))}
            extra={{
              texto: '000',
              onPulsar: () => setBuffer((b) => (b && b !== '0' && b.length < 8 ? `${b}000` : b)),
            }}
            onEnter={continuar}
          />
          <Boton onClick={continuar} disabled={!buffer}>
            Continuar
          </Boton>
        </>
      )}
      {error ? (
        <p className="campo__error" role="alert">
          {error}
        </p>
      ) : null}
    </Hoja>
  );
}

/** Saldo con la empresa por faltantes o rechazos (se consulta cuando hay señal). */
function MiCuenta() {
  const { api, contexto, perfil } = useApp();
  const [cuenta, setCuenta] = useState<CuentaCobrador | null>(null);
  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const lista = (await api.rpc('cuentas_cobradores', {
          p_org_id: contexto?.org_id,
        })) as CuentaCobrador[];
        if (vivo) setCuenta(lista.find((c) => c.cobrador_id === perfil?.id) ?? null);
      } catch {
        // Sin señal no se muestra.
      }
    })();
    return () => {
      vivo = false;
    };
  }, [api, contexto, perfil]);
  if (!cuenta) return null;
  return (
    <Tarjeta className="ficha__bloque" aria-labelledby="mi-cuenta">
      <h2 id="mi-cuenta" className="mas__subtitulo">
        Tu cuenta con la empresa
      </h2>
      <Saldo valor={cuenta.saldo} yo />
      <MovimientosCuenta cuenta={cuenta} />
    </Tarjeta>
  );
}
