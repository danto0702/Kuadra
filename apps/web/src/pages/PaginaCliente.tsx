import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { HojaCobro } from '../componentes/HojaCobro';
import { HojaPagoOficina } from '../componentes/HojaPagoOficina';
import { HojaComprobante } from '../componentes/HojaComprobante';
import { HojaDocumentos } from '../componentes/HojaDocumentos';
import { HojaCredito } from '../componentes/HojaCredito';
import { HojaEditarCliente } from '../componentes/HojaEditarCliente';
import { esGestion } from '../app/destinos';
import { HojaNovedad } from '../componentes/FormNovedad';
import { useApp, useConfig } from '../app/contexto';
import { useRuta } from '../app/useRuta';
import { enlaceWhatsApp, telefonoWhatsApp } from '../datos/comprobante';
import { fechaCorta, horaCorta, pesosTxt } from '../datos/formato';
import { TIPOS_NOVEDAD } from '../datos/operaciones';
import { etiquetasCreditos } from '../datos/ruta';
import { conComprobante } from '../datos/saldo';
import { Boton, Icono, InsigniaEstado, Tarjeta } from '../ui';
import { useSuscripcion } from '../app/useSuscripcion';

const ETIQUETA_CUOTA = { pendiente: 'Pendiente', parcial: 'Parcial', pagada: 'Pagada' } as const;
const NOMBRE_NOVEDAD = new Map<string, string>(TIPOS_NOVEDAD);

export function PaginaCliente() {
  const { id = '' } = useParams();
  const { db, contexto } = useApp();
  const { soloLectura } = useSuscripcion();
  const { filas, caja, cargando, org } = useRuta();
  const fila = filas.find((f) => f.cliente.id === id);
  const novedades = useLiveQuery(
    () => db.novedades.where('cliente_id').equals(id).toArray(),
    [db, id],
  );
  const [cobrando, setCobrando] = useState(false);
  const [novedad, setNovedad] = useState(false);
  const [oficina, setOficina] = useState(false);
  const [comprobante, setComprobante] = useState<string | null>(null);
  const [documentos, setDocumentos] = useState(false);
  // 'nuevo' o el id del crédito que se renueva.
  const [credito, setCredito] = useState<string | null>(null);
  const [editando, setEditando] = useState(false);
  const config = useConfig();
  const navegar = useNavigate();

  if (cargando) return <p className="pagina__apoyo">Cargando…</p>;
  if (!fila) {
    return (
      <>
        <h1 className="pagina__titulo">No encontramos al cliente</h1>
        <Link to="/clientes" className="boton boton--secundario">
          Volver a clientes
        </Link>
      </>
    );
  }
  const c = fila.cliente;
  const nombre = c.apodo || c.nombre;
  const tel = c.telefono;
  const wa = telefonoWhatsApp(tel);
  const varios = fila.creditos.length > 1;
  const etiquetas = etiquetasCreditos(fila.creditos.map((x) => x.credito));
  const pagos = fila.pagosHoy;
  const gestion = esGestion(contexto?.rol);
  const puedePrestar =
    gestion || (contexto?.rol === 'cobrador' && config.cobrador_crea_creditos === true);
  // Un cliente creado sin señal todavía no existe en el servidor.
  const sinSubir = c.local === true;

  return (
    <>
      <div className="ruta__cabeza">
        <div>
          <h1 className="pagina__titulo">{nombre}</h1>
          {c.apodo ? <p className="pagina__apoyo">{c.nombre}</p> : null}
        </div>
        {fila.estado ? <InsigniaEstado estado={fila.estado} /> : null}
      </div>

      {c.bloqueado ? (
        <p className="banner" role="note">
          <Icono id="lock" />
          <span>Bloqueado{c.motivo_bloqueo ? `: ${c.motivo_bloqueo}` : ''}</span>
        </p>
      ) : null}

      <Tarjeta className="ficha__bloque" aria-label="Contacto">
        <p>{c.direccion ?? 'Sin dirección'}</p>
        {c.documento ? <p className="pagina__apoyo">Documento {c.documento}</p> : null}
        <div className="ficha__acciones">
          {tel ? (
            <a className="boton boton--secundario" href={`tel:${tel.replace(/[^\d+]/g, '')}`}>
              <Icono id="user" />
              <span>Llamar</span>
            </a>
          ) : null}
          {wa ? (
            <a
              className="boton boton--secundario"
              href={enlaceWhatsApp(
                tel,
                `Hola ${c.nombre}, te escribo de ${org?.nombre ?? 'tu negocio'}.`,
              )}
              target="_blank"
              rel="noopener"
            >
              <Icono id="whatsapp" />
              <span>WhatsApp</span>
            </a>
          ) : null}
          {!tel ? <p className="pagina__apoyo">Sin teléfono registrado.</p> : null}
          {gestion && !sinSubir ? (
            <Boton
              variante="secundario"
              icono="pen"
              disabled={soloLectura}
              onClick={() => setEditando(true)}
            >
              Editar datos
            </Boton>
          ) : null}
        </div>
      </Tarjeta>

      <Tarjeta className="ficha__bloque" aria-labelledby="ficha-credito">
        <h2 id="ficha-credito" className="mas__subtitulo">
          {varios ? 'Créditos' : 'Crédito'}
        </h2>
        {fila.credito ? (
          <>
            <p>
              {varios ? 'Saldo total' : 'Saldo'}{' '}
              <strong className="cifra">{pesosTxt(fila.saldoTotal)}</strong>
              {fila.diasMora > 0 ? ` · ${fila.diasMora} días de mora` : ''}
            </p>
            {fila.creditos.map((x) => {
              const nombreCredito = etiquetas.get(x.credito.id) ?? 'crédito';
              const lista = (
                <ul className="ficha__lista">
                  {[...x.cuotas]
                    .sort(
                      (a, b) => a.vencimiento.localeCompare(b.vencimiento) || a.numero - b.numero,
                    )
                    .map((q) => (
                      <li key={q.id} className="ficha__fila">
                        <span>
                          Cuota {q.numero} · {fechaCorta(q.vencimiento)}
                        </span>
                        <span className="cifra">{pesosTxt(q.saldo)}</span>
                        <span className={`ficha__estado ficha__estado--${q.estadoCuota}`}>
                          {ETIQUETA_CUOTA[q.estadoCuota]}
                        </span>
                      </li>
                    ))}
                </ul>
              );
              return (
                <div key={x.credito.id} className="credito" data-testid="credito">
                  <h3>{nombreCredito}</h3>
                  {/* Con un solo crédito el saldo y la mora ya están arriba. */}
                  <p>
                    {varios ? (
                      <>
                        Saldo <strong className="cifra">{pesosTxt(x.saldo)}</strong> ·{' '}
                      </>
                    ) : null}
                    Próxima cuota <strong className="cifra">{pesosTxt(x.cuota.saldo)}</strong> el{' '}
                    {fechaCorta(x.cuota.vencimiento)}
                    {varios && x.diasMora > 0 ? ` · ${x.diasMora} días de mora` : ''}
                  </p>
                  {varios ? (
                    <details>
                      <summary>Ver cuotas</summary>
                      {lista}
                    </details>
                  ) : (
                    lista
                  )}
                  {puedePrestar && !sinSubir ? (
                    <Boton
                      variante="secundario"
                      icono="file-check"
                      disabled={soloLectura}
                      onClick={() => setCredito(x.credito.id)}
                      aria-label={varios ? `Renovar ${nombreCredito}` : undefined}
                    >
                      {varios ? 'Renovar' : 'Renovar crédito'}
                    </Boton>
                  ) : null}
                </div>
              );
            })}
          </>
        ) : (
          <p className="pagina__apoyo">
            Este cliente aún no tiene un crédito activo.
            {puedePrestar ? '' : ' Pídele a tu supervisor que lo cree.'}
          </p>
        )}
        {fila.credito && fila.saldoTotal > 0 ? (
          <Boton
            icono="money"
            disabled={soloLectura || !caja || caja.estado === 'precerrada'}
            onClick={() => setCobrando(true)}
            aria-label={`Cobrar a ${nombre}`}
          >
            Cobrar
          </Boton>
        ) : null}
        {esGestion(contexto?.rol) && fila.credito && fila.saldoTotal > 0 ? (
          <Boton
            variante="secundario"
            icono="building"
            disabled={soloLectura}
            onClick={() => setOficina(true)}
          >
            Registrar pago de oficina
          </Boton>
        ) : null}
        {puedePrestar && !sinSubir ? (
          <Boton
            variante={fila.credito ? 'secundario' : 'primario'}
            icono="file-check"
            disabled={soloLectura}
            onClick={() => setCredito('nuevo')}
          >
            Nuevo crédito
          </Boton>
        ) : null}
        {puedePrestar && sinSubir ? (
          <p className="pagina__apoyo">
            El cliente aún no se ha enviado. Cuando haya señal podrás crear su crédito.
          </p>
        ) : null}
        {!caja && fila.credito ? (
          <p className="pagina__apoyo">
            Tu caja de hoy no está abierta. Pídele a tu supervisor que la abra.
          </p>
        ) : null}
      </Tarjeta>

      <Tarjeta className="ficha__bloque" aria-labelledby="ficha-pagos">
        <h2 id="ficha-pagos" className="mas__subtitulo">
          Pagos de hoy
        </h2>
        {pagos.length === 0 ? (
          <p className="pagina__apoyo">Todavía no has cobrado a este cliente hoy.</p>
        ) : (
          <ul className="ficha__lista">
            {pagos.map((p, i) => (
              <li key={p.id} className="ficha__fila">
                <span>
                  {horaCorta(p.creado_ms, org?.zona_horaria)} ·{' '}
                  {p.metodo === 'efectivo' ? 'Efectivo' : 'Digital'}
                  {p.origen === 'oficina' ? ' (oficina)' : ''}
                </span>
                <span className="cifra">{pesosTxt(p.monto)}</span>
                <span className="ficha__estado">
                  {p.estado === 'subido'
                    ? 'Enviado'
                    : p.estado === 'rechazado'
                      ? 'Rechazado'
                      : 'Sin enviar'}
                  {p.estado_verificacion === 'por_verificar' ? ' · Por verificar' : ''}
                </span>
                {/* Un cobro mixto es un solo comprobante: el botón sale una vez. */}
                {conComprobante(p) &&
                pagos.findIndex((x) => x.grupo_pago_id === p.grupo_pago_id) === i ? (
                  <Boton
                    variante="secundario"
                    onClick={() => setComprobante(p.grupo_pago_id)}
                    aria-label={`Comprobante del pago de ${pesosTxt(p.monto)}, ${horaCorta(p.creado_ms, org?.zona_horaria)}`}
                  >
                    Comprobante
                  </Boton>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Tarjeta>

      {contexto?.rol !== 'bodeguero' ? (
        <Tarjeta className="ficha__bloque" aria-labelledby="ficha-documentos">
          <h2 id="ficha-documentos" className="mas__subtitulo">
            Documentos
          </h2>
          <p className="pagina__apoyo">Se generan con conexión, también de créditos ya pagados.</p>
          <Boton variante="secundario" icono="file-check" onClick={() => setDocumentos(true)}>
            Estado de cuenta y paz y salvo
          </Boton>
        </Tarjeta>
      ) : null}

      <Tarjeta className="ficha__bloque" aria-labelledby="ficha-novedades">
        <h2 id="ficha-novedades" className="mas__subtitulo">
          Novedades
        </h2>
        {(novedades ?? []).length === 0 ? (
          <p className="pagina__apoyo">Sin novedades registradas en este teléfono.</p>
        ) : (
          <ul className="ficha__lista">
            {(novedades ?? []).map((n) => (
              <li key={n.id} className="ficha__fila">
                <span>
                  {NOMBRE_NOVEDAD.get(n.tipo) ?? n.tipo}
                  {n.fecha_promesa ? ` para el ${fechaCorta(n.fecha_promesa)}` : ''}
                  {n.nota ? ` — ${n.nota}` : ''}
                </span>
                <span className="ficha__estado">
                  {n.estado === 'subido'
                    ? 'Enviada'
                    : n.estado === 'rechazado'
                      ? 'Rechazada'
                      : 'Sin enviar'}
                </span>
              </li>
            ))}
          </ul>
        )}
        <Boton
          variante="secundario"
          icono="flag"
          disabled={soloLectura}
          onClick={() => setNovedad(true)}
        >
          Registrar novedad
        </Boton>
      </Tarjeta>

      {comprobante ? (
        <HojaComprobante grupoId={comprobante} onCerrar={() => setComprobante(null)} />
      ) : null}
      {documentos ? (
        <HojaDocumentos clienteId={c.id} nombre={nombre} onCerrar={() => setDocumentos(false)} />
      ) : null}
      {credito ? (
        <HojaCredito
          fila={fila}
          renovarId={credito === 'nuevo' ? null : credito}
          onCerrar={() => setCredito(null)}
        />
      ) : null}
      {editando ? (
        <HojaEditarCliente
          cliente={c}
          conCredito={fila.credito !== null}
          onCerrar={() => setEditando(false)}
          onMovido={(ruta) =>
            navegar('/clientes', { state: { movido: `${nombre} pasó a ${ruta}.` } })
          }
        />
      ) : null}
      {oficina ? <HojaPagoOficina fila={fila} onCerrar={() => setOficina(false)} /> : null}
      {cobrando ? <HojaCobro fila={fila} onCerrar={() => setCobrando(false)} /> : null}
      {novedad ? (
        <HojaNovedad clienteId={c.id} nombre={nombre} onCerrar={() => setNovedad(false)} />
      ) : null}
    </>
  );
}
