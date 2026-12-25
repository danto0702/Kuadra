import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp, useConfig } from '../app/contexto';
import { AvisoRechazos } from '../componentes/AvisoRechazos';
import { HojaComprobante } from '../componentes/HojaComprobante';
import { useAhora, useRuta } from '../app/useRuta';
import { horaCorta, pesosTxt } from '../datos/formato';
import {
  MOTIVOS_ANULACION,
  dentroDeVentana,
  descartarRechazado,
  deshacerCobro,
  ventanaAnulacionMin,
} from '../datos/operaciones';
import { conComprobante, pagoVigente } from '../datos/saldo';
import type { PagoLocal } from '../datos/tipos';
import { Boton, Hoja, Icono, Tarjeta } from '../ui';
import { useSuscripcion } from '../app/useSuscripcion';

interface Grupo {
  id: string;
  cliente: string;
  pagos: PagoLocal[];
  total: number;
}

export function PaginaCobros() {
  const { soloLectura } = useSuscripcion();
  const { db, entorno, api, sync, contexto } = useApp();
  const config = useConfig();
  const { pagos, clientes, caja, org, filas } = useRuta();
  const deOficina = filas.flatMap((f) =>
    f.pagosHoy
      .filter((p) => p.origen === 'oficina')
      .map((p) => ({ p, cliente: f.cliente.apodo || f.cliente.nombre })),
  );
  const rechazadosCola = useLiveQuery(
    () => db.outbox.where('estado').equals('rechazado').toArray(),
    [db],
  );
  const ahora = useAhora(5000);
  const [deshaciendo, setDeshaciendo] = useState<Grupo | null>(null);
  const [motivo, setMotivo] = useState<string>(MOTIVOS_ANULACION[0]);
  const [error, setError] = useState<string | null>(null);
  const [comprobante, setComprobante] = useState<string | null>(null);

  const grupos = useMemo(() => {
    const nombres = new Map(clientes.map((c) => [c.id, c.apodo || c.nombre]));
    const mapa = new Map<string, Grupo>();
    for (const p of pagos) {
      if (p.origen === 'oficina') continue;
      if (caja && p.sesion_caja_id !== caja.id) continue;
      if (p.anulado_en) continue;
      const g = mapa.get(p.grupo_pago_id) ?? {
        id: p.grupo_pago_id,
        cliente: nombres.get(p.cliente_id) ?? 'Cliente',
        pagos: [],
        total: 0,
      };
      g.pagos.push(p);
      if (pagoVigente(p)) g.total += p.monto;
      mapa.set(p.grupo_pago_id, g);
    }
    return [...mapa.values()].sort(
      (a, b) => (b.pagos[0]?.creado_ms ?? 0) - (a.pagos[0]?.creado_ms ?? 0),
    );
  }, [pagos, clientes, caja]);

  const ventana = ventanaAnulacionMin(config);

  async function confirmarDeshacer() {
    if (!deshaciendo) return;
    setError(null);
    try {
      await sync.sinEnviar(() => deshacerCobro(entorno, api, deshaciendo.id, motivo));
      void sync.descargarFresca();
      setDeshaciendo(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos deshacer el cobro.');
    }
  }

  return (
    <>
      <div className="ruta__cabeza">
        <h1 className="pagina__titulo">Cobros</h1>
      </div>

      <AvisoRechazos filas={filas} />

      {(rechazadosCola ?? []).length > 0 ? (
        <Tarjeta className="ficha__bloque" aria-labelledby="rechazados">
          <h2 id="rechazados" className="mas__subtitulo">
            Registros rechazados
          </h2>
          <ul className="ficha__lista">
            {(rechazadosCola ?? []).map((i) => (
              <li key={i.clave} className="ficha__fila ficha__fila--alerta" role="alert">
                <span>
                  <Icono id="alert" tamano={18} />{' '}
                  {i.mensaje || 'El servidor rechazó este registro.'}{' '}
                  {i.tabla === 'pagos' ? `(${pesosTxt(Number(i.fila.monto))})` : ''}
                </span>
                <Boton variante="secundario" onClick={() => void descartarRechazado(db, i.clave)}>
                  Entendido
                </Boton>
              </li>
            ))}
          </ul>
        </Tarjeta>
      ) : null}

      <Tarjeta className="ficha__bloque" aria-labelledby="cobros-hoy" data-tour="cobros-hoy">
        <h2 id="cobros-hoy" className="mas__subtitulo">
          Cobros de hoy
        </h2>
        {grupos.length === 0 ? (
          <p className="pagina__apoyo">Aún no has registrado cobros hoy.</p>
        ) : (
          <ul className="ficha__lista">
            {grupos.map((g) => {
              const primero = g.pagos[0]!;
              const enVerificacion = g.pagos.some((p) => p.estado_verificacion === 'rechazado');
              const puede =
                !primero.anulado_en &&
                caja?.estado !== 'precerrada' &&
                !enVerificacion &&
                primero.estado !== 'rechazado' &&
                // El servidor no deja que un supervisor anule lo que ya se envió.
                !(contexto?.rol === 'supervisor' && g.pagos.some((p) => p.estado === 'subido')) &&
                dentroDeVentana(primero, ventana, ahora);
              const estado = enVerificacion
                ? 'Rechazado en verificación'
                : g.pagos.some((p) => p.estado === 'rechazado')
                  ? 'Rechazado'
                  : g.pagos.every((p) => p.estado === 'subido')
                    ? 'Enviado'
                    : 'Sin enviar';
              return (
                <li key={g.id} className="ficha__fila">
                  <span>
                    {g.cliente} · {horaCorta(primero.creado_ms, org?.zona_horaria)} ·{' '}
                    {[
                      ...new Set(
                        g.pagos.map((p) => (p.metodo === 'efectivo' ? 'Efectivo' : 'Digital')),
                      ),
                    ].join(' + ')}
                    {new Set(g.pagos.map((p) => p.credito_id)).size > 1
                      ? ` · repartido en ${new Set(g.pagos.map((p) => p.credito_id)).size} créditos`
                      : ''}
                  </span>
                  <span className="cifra">{pesosTxt(g.total)}</span>
                  <span className="ficha__estado">
                    {estado}
                    {g.pagos.some((p) => p.estado_verificacion === 'por_verificar')
                      ? ' · Por verificar'
                      : ''}
                  </span>
                  {g.pagos.some(conComprobante) ? (
                    <Boton
                      variante="secundario"
                      onClick={() => setComprobante(g.id)}
                      aria-label={`Comprobante de ${g.cliente}`}
                    >
                      Comprobante
                    </Boton>
                  ) : null}
                  {puede ? (
                    <Boton
                      variante="secundario"
                      // Lo que aún no se envió se puede deshacer: solo está en este teléfono.
                      disabled={soloLectura && g.pagos.some((p) => p.estado === 'subido')}
                      onClick={() => setDeshaciendo(g)}
                      aria-label={`Deshacer cobro de ${g.cliente}`}
                    >
                      Deshacer
                    </Boton>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Tarjeta>

      {deOficina.length > 0 ? (
        <Tarjeta className="ficha__bloque" aria-labelledby="cobros-oficina">
          <h2 id="cobros-oficina" className="mas__subtitulo">
            Recibidos en la oficina hoy
          </h2>
          <ul className="ficha__lista">
            {deOficina.map(({ p, cliente }) => (
              <li key={p.id} className="ficha__fila">
                <span>
                  {cliente} · {p.metodo === 'efectivo' ? 'Efectivo' : 'Transferencia'}
                </span>
                <span className="cifra">{pesosTxt(p.monto)}</span>
                <span className="ficha__estado">Cobrado</span>
                {conComprobante(p) ? (
                  <Boton
                    variante="secundario"
                    onClick={() => setComprobante(p.grupo_pago_id)}
                    aria-label={`Comprobante de ${cliente}`}
                  >
                    Comprobante
                  </Boton>
                ) : null}
              </li>
            ))}
          </ul>
        </Tarjeta>
      ) : null}

      {comprobante ? (
        <HojaComprobante grupoId={comprobante} onCerrar={() => setComprobante(null)} />
      ) : null}

      {deshaciendo ? (
        <Hoja titulo="Deshacer cobro" onCerrar={() => setDeshaciendo(null)}>
          <p>
            Vas a deshacer el cobro de {pesosTxt(deshaciendo.total)} a {deshaciendo.cliente}.
          </p>
          {deshaciendo.pagos.some((p) => p.estado === 'subido') ? (
            <div className="campo">
              <label className="campo__etiqueta" htmlFor="motivo-cobros">
                Motivo
              </label>
              <select
                id="motivo-cobros"
                className="campo__entrada"
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
              >
                {MOTIVOS_ANULACION.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </div>
          ) : null}
          {error ? (
            <p className="campo__error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="hoja__acciones">
            <Boton variante="peligro" onClick={() => void confirmarDeshacer()}>
              Sí, deshacer
            </Boton>
            <Boton variante="secundario" onClick={() => setDeshaciendo(null)}>
              No
            </Boton>
          </div>
        </Hoja>
      ) : null}
    </>
  );
}
