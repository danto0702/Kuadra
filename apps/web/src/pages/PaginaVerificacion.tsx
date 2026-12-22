import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router';
import { useApp, useOrg } from '../app/contexto';
import { esGestion } from '../app/destinos';
import { useAhora } from '../app/useRuta';
import { VISTA_INICIAL, VisorComprobante, acercar, girar } from '../componentes/VisorComprobante';
import type { Vista } from '../componentes/VisorComprobante';
import { ErrorApi } from '../datos/api';
import { fechaHoraLegible } from '../datos/comprobante';
import { MOTIVOS_RECHAZO } from '../datos/decisiones';
import { pesosTxt } from '../datos/formato';
import type { CodigoAlerta, ElementoBandeja } from '../datos/tipos';
import { Boton, Hoja, Icono, Tarjeta } from '../ui';

const LIMITE = 50;
const ALERTAS_GRAVES: ReadonlySet<CodigoAlerta> = new Set<CodigoAlerta>([
  'referencia_parecida',
  'rechazos_previos',
  'credito_no_activo',
]);

const ATAJOS: ReadonlyArray<readonly [string, string]> = [
  ['A', 'Aprobar'],
  ['R', 'Rechazar (luego 1, 2, 3 o 4 para el motivo)'],
  ['→ o J', 'Siguiente'],
  ['← o K', 'Anterior'],
  ['+ / −', 'Acercar o alejar'],
  ['G', 'Girar'],
  ['Z', 'Deshacer la última decisión'],
  ['?', 'Ver esta ayuda'],
];

export function PaginaVerificacion() {
  const { contexto } = useApp();
  if (!esGestion(contexto?.rol)) {
    return (
      <>
        <h1 className="pagina__titulo">Verificación</h1>
        <p className="pagina__apoyo">Solo el administrador o el supervisor revisan comprobantes.</p>
      </>
    );
  }
  return <Bandeja orgId={contexto!.org_id} />;
}

function Bandeja({ orgId }: { orgId: string }) {
  const { api, db, cola } = useApp();
  const org = useOrg();
  const [items, setItems] = useState<ElementoBandeja[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [actualId, setActualId] = useState<string | null>(null);
  const [vista, setVista] = useState<Vista>(VISTA_INICIAL);
  const [rechazando, setRechazando] = useState(false);
  const [ayuda, setAyuda] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const cargandoMas = useRef(false);
  const [, repintar] = useReducer((n: number) => n + 1, 0);
  const decisiones = useLiveQuery(() => db.decisiones.orderBy('orden').toArray(), [db]);
  const ahora = useAhora(500);

  useEffect(() => cola.suscribir(repintar), [cola]);

  const pedir = useCallback(
    async (despues: string | null) =>
      (await api.rpc('bandeja_verificacion', {
        p_org_id: orgId,
        p_limite: LIMITE,
        p_despues: despues,
      })) as ElementoBandeja[],
    [api, orgId],
  );

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const lista = await pedir(null);
      setItems(lista);
      setTotal(lista[0]?.total_pendientes ?? 0);
    } catch (err) {
      setError(
        err instanceof ErrorApi && err.estado === 0
          ? 'Sin conexión: la bandeja necesita internet.'
          : 'No pudimos traer la bandeja. Inténtalo de nuevo.',
      );
    }
  }, [pedir]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  // Evita que una pulsación repetida decida dos veces el mismo pago antes de repintar.
  const decididos = useRef(new Set<string>());
  const enCola = new Set((decisiones ?? []).map((d) => d.pago_id));
  // Ya está en la cola (y fuera de la lista): se libera el seguro por si vuelve tras un error.
  enCola.forEach((id) => decididos.current.delete(id));
  const visibles = (items ?? []).filter(
    (i) => !enCola.has(i.pago.id) && !cola.aplicadas.has(i.pago.id),
  );
  const indice = Math.max(
    0,
    visibles.findIndex((i) => i.pago.id === actualId),
  );
  const actual = visibles[indice];
  const siguiente = visibles[indice + 1];
  const quedan = Math.max(0, total - (items?.length ?? 0)) + visibles.length;

  // Fija el elemento actual para que no salte cuando cambia la lista.
  const idVisible = actual?.pago.id ?? null;
  useEffect(() => {
    if (idVisible && idVisible !== actualId) setActualId(idVisible);
  }, [idVisible, actualId]);
  useEffect(() => setVista(VISTA_INICIAL), [idVisible]);

  // Siguiente página cuando quedan pocos.
  useEffect(() => {
    if (!items || visibles.length > 5 || total <= items.length || cargandoMas.current) return;
    const ultimo = items[items.length - 1];
    if (!ultimo) return;
    cargandoMas.current = true;
    void pedir(ultimo.pago.synced_at)
      .then((mas) => {
        setItems((actuales) => {
          const ya = new Set((actuales ?? []).map((i) => i.pago.id));
          return [...(actuales ?? []), ...mas.filter((i) => !ya.has(i.pago.id))];
        });
      })
      .catch(() => undefined)
      .finally(() => {
        cargandoMas.current = false;
      });
  }, [items, visibles.length, total, pedir]);

  // URL firmada del comprobante actual y precarga del siguiente.
  const pedidas = useRef(new Set<string>());
  const rutaActual = actual?.pago.foto_path ?? null;
  const rutaSiguiente = siguiente?.pago.foto_path ?? null;
  useEffect(() => {
    for (const path of [rutaActual, rutaSiguiente]) {
      if (!path || pedidas.current.has(path)) continue;
      pedidas.current.add(path);
      void api
        .urlArchivo(path)
        .then((url) => {
          new Image().src = url;
          setUrls((u) => ({ ...u, [path]: url }));
        })
        .catch(() => {
          pedidas.current.delete(path);
          setUrls((u) => ({ ...u, [path]: '' }));
        });
    }
  }, [api, rutaActual, rutaSiguiente]);

  function mover(paso: number) {
    const destino = visibles[Math.min(visibles.length - 1, Math.max(0, indice + paso))];
    if (destino) setActualId(destino.pago.id);
  }

  async function decidir(aprobar: boolean, motivo?: string) {
    if (!actual || decididos.current.has(actual.pago.id)) return;
    const id = actual.pago.id;
    decididos.current.add(id);
    setRechazando(false);
    const proximo = visibles[indice + 1] ?? visibles[indice - 1];
    await cola.agregar({
      pago_id: id,
      aprobar,
      motivo,
      cliente: actual.cliente.apodo || actual.cliente.nombre,
      monto: actual.pago.monto,
    });
    setActualId(proximo?.pago.id ?? null);
  }

  async function deshacer(pagoId?: string) {
    const d = await cola.deshacer(pagoId);
    if (!d) return;
    decididos.current.delete(d.pago_id);
    setActualId(d.pago_id);
  }

  const teclas = useRef<(e: KeyboardEvent) => void>(() => undefined);
  teclas.current = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || rechazando || ayuda) return;
    const destino = e.target as HTMLElement;
    if (destino.closest?.('input, textarea, select')) return;
    const tecla = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (tecla === 'a' && !e.repeat) void decidir(true);
    else if (tecla === 'r' && actual) setRechazando(true);
    else if (tecla === 'ArrowRight' || tecla === 'j') mover(1);
    else if (tecla === 'ArrowLeft' || tecla === 'k') mover(-1);
    else if (tecla === '+' || tecla === '=') setVista((v) => acercar(v, 1.25));
    else if (tecla === '-' || tecla === '−') setVista((v) => acercar(v, 0.8));
    else if (tecla === 'g') setVista(girar);
    else if (tecla === 'z' && !e.repeat) void deshacer();
    else if (tecla === '?') setAyuda(true);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const oir = (e: KeyboardEvent) => teclas.current(e);
    window.addEventListener('keydown', oir);
    return () => window.removeEventListener('keydown', oir);
  }, []);

  const url = actual?.pago.foto_path ? urls[actual.pago.foto_path] : undefined;
  const nombre = actual ? actual.cliente.apodo || actual.cliente.nombre : '';
  const enEspera = useMemo(() => [...(decisiones ?? [])].reverse(), [decisiones]);

  return (
    <>
      <div className="ruta__cabeza">
        <h1 className="pagina__titulo">Verificación</h1>
        <div className="bandeja__cabeza">
          {items ? (
            <p className="bandeja__contador" role="status">
              Quedan {quedan}
            </p>
          ) : null}
          <Boton
            variante="secundario"
            onClick={() => setAyuda(true)}
            aria-label="Atajos de teclado (?)"
          >
            Atajos ?
          </Boton>
          <Boton variante="secundario" icono="sync" onClick={() => void cargar()}>
            Actualizar
          </Boton>
        </div>
      </div>

      {error ? (
        <p className="banner" role="alert">
          <Icono id="alert" />
          <span>{error}</span>
        </p>
      ) : null}
      {cola.ultimoError ? (
        <p className="banner" role="alert">
          <Icono id="alert" />
          <span>{cola.ultimoError}</span>
        </p>
      ) : null}
      {!items && !error ? <p className="pagina__apoyo">Cargando comprobantes…</p> : null}
      {items && !actual ? (
        <Tarjeta className="vacio">
          <p className="vacio__frase">No hay comprobantes por verificar.</p>
        </Tarjeta>
      ) : null}

      {actual ? (
        <div className="bandeja" data-testid="bandeja" data-pago={actual.pago.id}>
          <section className="bandeja__foto" aria-label="Comprobante">
            {actual.pago.foto_path && url ? (
              <VisorComprobante
                url={url}
                alt={`Comprobante del pago de ${nombre}`}
                vista={vista}
                onCambio={setVista}
              />
            ) : (
              <div className="bandeja__sin-foto">
                <Icono id="camera" tamano={32} />
                <p>
                  {!actual.pago.foto_path
                    ? 'Sin comprobante'
                    : url === ''
                      ? 'No se pudo cargar el comprobante'
                      : 'Cargando comprobante…'}
                </p>
              </div>
            )}
          </section>
          <Tarjeta className="bandeja__datos" aria-label="Datos del pago">
            <h2 className="mas__subtitulo">
              <Link to={`/clientes/${actual.cliente.id}`}>{nombre}</Link>
            </h2>
            <p className="cobro__monto">{pesosTxt(actual.pago.monto)}</p>
            <dl className="bandeja__lista">
              <dt>Banco</dt>
              <dd>{actual.pago.banco ?? 'Sin dato'}</dd>
              <dt>Referencia</dt>
              <dd className="bandeja__referencia">{actual.pago.referencia ?? 'Sin dato'}</dd>
              <dt>Entró a</dt>
              <dd>
                {actual.pago.cuenta_destino === 'negocio'
                  ? 'Cuenta del negocio'
                  : 'Cuenta del cobrador'}
              </dd>
              <dt>Cuota esperada</dt>
              <dd>
                {actual.cuota_esperada === null ? 'Sin cuota' : pesosTxt(actual.cuota_esperada)}
              </dd>
              <dt>Registrado</dt>
              <dd>
                {fechaHoraLegible(
                  actual.pago.client_created_at ?? actual.pago.synced_at,
                  org?.zona_horaria,
                )}
              </dd>
              <dt>Cobrador</dt>
              <dd>
                {actual.cobrador?.nombre ?? 'Oficina'} · {actual.ruta.nombre}
              </dd>
            </dl>
            {actual.alertas.length > 0 ? (
              <ul className="bandeja__alertas" aria-label="Alertas de riesgo">
                {actual.alertas.map((a) => {
                  const grave = ALERTAS_GRAVES.has(a.codigo);
                  return (
                    <li
                      key={a.codigo}
                      className={`alerta ${grave ? 'alerta--grave' : 'alerta--revisar'}`}
                    >
                      <Icono id="alert" tamano={18} />
                      <span>
                        <strong>{grave ? 'Riesgo:' : 'Revisar:'}</strong> {a.texto}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="pagina__apoyo">Sin alertas.</p>
            )}
            <div className="bandeja__acciones">
              <Boton icono="check" onClick={() => void decidir(true)} aria-keyshortcuts="A">
                Aprobar (A)
              </Boton>
              <Boton variante="peligro" onClick={() => setRechazando(true)} aria-keyshortcuts="R">
                Rechazar (R)
              </Boton>
              <Boton variante="fantasma" onClick={() => mover(-1)} disabled={indice === 0}>
                Anterior
              </Boton>
              <Boton
                variante="fantasma"
                onClick={() => mover(1)}
                disabled={indice >= visibles.length - 1}
              >
                Siguiente
              </Boton>
            </div>
          </Tarjeta>
        </div>
      ) : null}

      {enEspera.length > 0 ? (
        <Tarjeta className="ficha__bloque" aria-labelledby="cola-titulo">
          <h2 id="cola-titulo" className="mas__subtitulo">
            Por enviar ({enEspera.length})
          </h2>
          <ul className="ficha__lista bandeja__cola">
            {enEspera.map((d) => (
              <li key={d.pago_id} className="ficha__fila">
                <span>
                  {d.cliente} · {pesosTxt(d.monto)}
                </span>
                <span className="ficha__estado">
                  {d.aprobar ? 'Aprobar' : `Rechazar: ${d.motivo}`}
                  {d.intentos > 0
                    ? ' · reintentando'
                    : ` · en ${Math.max(0, Math.ceil((d.vence_ms - ahora) / 1000))} s`}
                </span>
                {d.intentos === 0 ? (
                  <Boton
                    variante="secundario"
                    onClick={() => void deshacer(d.pago_id)}
                    aria-label={`Deshacer decisión de ${d.cliente}`}
                  >
                    Deshacer
                  </Boton>
                ) : null}
              </li>
            ))}
          </ul>
        </Tarjeta>
      ) : null}

      {rechazando ? (
        <HojaRechazo
          onCerrar={() => setRechazando(false)}
          onRechazar={(m) => void decidir(false, m)}
        />
      ) : null}
      {ayuda ? (
        <Hoja titulo="Atajos de teclado" onCerrar={() => setAyuda(false)}>
          <dl className="bandeja__lista">
            {ATAJOS.map(([t, d]) => (
              <div key={t} className="bandeja__atajo">
                <dt>
                  <kbd>{t}</kbd>
                </dt>
                <dd>{d}</dd>
              </div>
            ))}
          </dl>
        </Hoja>
      ) : null}
    </>
  );
}

function HojaRechazo({
  onCerrar,
  onRechazar,
}: {
  onCerrar(): void;
  onRechazar(motivo: string): void;
}) {
  const [otro, setOtro] = useState(false);
  const [texto, setTexto] = useState('');
  const [error, setError] = useState(false);

  useEffect(() => {
    if (otro) return;
    const oir = (e: KeyboardEvent) => {
      const motivo = MOTIVOS_RECHAZO[Number(e.key) - 1];
      if (motivo) onRechazar(motivo);
      else if (e.key === '4') setOtro(true);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', oir);
    return () => window.removeEventListener('keydown', oir);
  }, [otro, onRechazar]);

  return (
    <Hoja titulo="¿Por qué rechazas el pago?" onCerrar={onCerrar}>
      <p className="pagina__apoyo">El abono se revierte y el cliente vuelve a deber ese valor.</p>
      <div className="hoja__acciones">
        {MOTIVOS_RECHAZO.map((m, i) => (
          <Boton key={m} variante="secundario" onClick={() => onRechazar(m)}>
            {i + 1}. {m}
          </Boton>
        ))}
        <Boton variante="secundario" onClick={() => setOtro(true)} aria-expanded={otro}>
          4. Otro
        </Boton>
      </div>
      {otro ? (
        <form
          className="formulario"
          onSubmit={(e) => {
            e.preventDefault();
            if (texto.trim()) onRechazar(texto.trim());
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
          <Boton type="submit" variante="peligro">
            Rechazar
          </Boton>
        </form>
      ) : null}
    </Hoja>
  );
}
