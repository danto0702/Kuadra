import { Component, lazy, Suspense, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { aplicarOrden, longitudRecorrido, optimizarRecorrido } from '@kuadra/dominio';
import { useApp } from '../app/contexto';
import { esGestion } from '../app/destinos';
import { useRuta } from '../app/useRuta';
import type { EstadoLienzo, Pin } from '../componentes/mapa/Lienzo';
import { TarjetaParada } from '../componentes/mapa/TarjetaParada';
import { coincide } from '../datos/busqueda';
import { pesosTxt } from '../datos/formato';
import {
  conOrdenDeHoy,
  conSeleccion,
  distanciaTxt,
  estadoPin,
  moverParada,
  TEXTO_PIN,
} from '../datos/mapa';
import { fijarUbicacion, modificarPlan } from '../datos/operaciones';
import { paradasDeHoy } from '../datos/ruta';
import type { FilaRuta } from '../datos/ruta';
import type { Sincronizador } from '../datos/sync';
import type { PlanVisitas } from '../datos/tipos';
import { obtenerUbicacion } from '../datos/ubicacion';
import { Boton, Casilla, Icono, Tarjeta } from '../ui';
import { useSuscripcion } from '../app/useSuscripcion';
import { MENSAJE_SOLO_LECTURA } from '../datos/suscripcion';

const Lienzo = lazy(() => import('../componentes/mapa/Lienzo'));
const PAGINA = 20;
const nombreDe = (f: FilaRuta) => f.cliente.apodo || f.cliente.nombre;

/** Si el trozo del mapa no carga, la lista sigue funcionando. */
class SinLienzo extends Component<{ children: ReactNode }, { fallo: boolean }> {
  override state = { fallo: false };
  static getDerivedStateFromError() {
    return { fallo: true };
  }
  override render() {
    if (!this.state.fallo) return this.props.children;
    return <p className="mapa__espera">No pudimos cargar el mapa. La lista funciona igual.</p>;
  }
}

const envios = new WeakMap<Sincronizador, number>();
/** Junta varios toques seguidos en un solo envío. */
function programarEnvio(sync: Sincronizador) {
  window.clearTimeout(envios.get(sync));
  envios.set(
    sync,
    window.setTimeout(() => void sync.sincronizar({ forzar: true }), 1500),
  );
}

type Marcando = { tipo: 'base' } | { tipo: 'cliente'; id: string; nombre: string };

export function PaginaMapa() {
  const { db, entorno, sync, contexto } = useApp();
  const { filas, plan, hoy, cargando } = useRuta();
  const gestion = esGestion(contexto?.rol);
  const { soloLectura } = useSuscripcion();
  const avisos = useLiveQuery(() => db.leerMeta<string[]>('avisos_mapa'), [db]);

  const [estadoMapa, setEstadoMapa] = useState<EstadoLienzo | null>(null);
  const [tocados, setTocados] = useState<string[] | null>(null);
  const [marcando, setMarcando] = useState<Marcando | null>(null);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [anuncio, setAnuncio] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [mejora, setMejora] = useState<{ antes: number; ahora: number; orden: string[] } | null>(
    null,
  );
  const [nombreBase, setNombreBase] = useState<string | null>(null);
  const [consulta, setConsulta] = useState('');
  const [limiteSin, setLimiteSin] = useState(PAGINA);
  const centro = useRef<(() => { lat: number; lng: number }) | null>(null);
  const foco = useRef<string | null>(null);
  const zona = useRef<HTMLDivElement>(null);

  const paradas = useMemo(() => paradasDeHoy(filas, plan, hoy), [filas, plan, hoy]);
  const ids = paradas.map((f) => f.cliente.id);
  const base = plan?.base ?? null;
  const circuito = plan?.circuito ?? false;

  const ubicadas = useMemo(
    () =>
      paradas.flatMap((f) => {
        const { lat, lng, id } = f.cliente;
        return lat === null || lng === null ? [] : [{ id, lat, lng }];
      }),
    [paradas],
  );
  const metros = longitudRecorrido(ubicadas, { base, circuito });

  const pines = useMemo(
    () =>
      paradas.flatMap((f, i): Pin[] => {
        const { lat, lng, id } = f.cliente;
        if (lat === null || lng === null) return [];
        const estado = estadoPin(f);
        const puesto = tocados ? tocados.indexOf(id) + 1 : i + 1;
        const etiqueta = puesto ? `Parada ${puesto}` : 'Sin numerar';
        return [
          {
            id,
            lat,
            lng,
            estado,
            numero: puesto ? String(puesto) : '·',
            nombre: `${etiqueta}: ${nombreDe(f)}, ${TEXTO_PIN[estado]}`,
          },
        ];
      }),
    [paradas, tocados],
  );
  const linea = useMemo(() => {
    const puntos = ubicadas.map((p): [number, number] => [p.lng, p.lat]);
    if (base) puntos.unshift([base.lng, base.lat]);
    if (base && circuito) puntos.push([base.lng, base.lat]);
    return puntos.length > 1 ? puntos : [];
  }, [ubicadas, base, circuito]);

  // Tras reordenar, el foco vuelve al mismo botón de la misma parada.
  const clave = ids.join();
  useLayoutEffect(() => {
    if (!foco.current) return;
    document.getElementById(foco.current)?.focus();
    foco.current = null;
  }, [clave]);

  async function guardar(cambiar: (p: PlanVisitas) => PlanVisitas) {
    setError(null);
    if (soloLectura) {
      setError(MENSAJE_SOLO_LECTURA);
      return;
    }
    try {
      await modificarPlan(entorno, cambiar);
      programarEnvio(sync);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos guardar el cambio.');
    }
  }

  async function ubicar(clienteId: string, punto: { lat: number; lng: number }) {
    setError(null);
    if (soloLectura) {
      setError(MENSAJE_SOLO_LECTURA);
      return;
    }
    try {
      await fijarUbicacion(entorno, clienteId, punto);
      setAnuncio('Ubicación guardada.');
      programarEnvio(sync);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos guardar la ubicación.');
    }
  }

  async function miUbicacion() {
    setError(null);
    setAnuncio('Buscando tu ubicación…');
    const punto = await obtenerUbicacion(10_000, true);
    if (!punto) {
      setAnuncio('');
      setError('No pudimos obtener tu ubicación. Revisa el permiso o márcala en el mapa.');
    }
    return punto;
  }

  const ponerBase = (punto: { lat: number; lng: number }) => {
    const nombre = (nombreBase ?? base?.nombre ?? '').trim() || 'Base';
    setMejora(null);
    void guardar((p) => ({
      ...p,
      base: { nombre, lat: Number(punto.lat.toFixed(6)), lng: Number(punto.lng.toFixed(6)) },
    }));
    setAnuncio(`Punto de partida: ${nombre}.`);
  };

  function marcar(m: Marcando) {
    setTocados(null);
    setAbierta(null);
    setMarcando(m);
    zona.current?.scrollIntoView({ block: 'start' });
  }

  function alPunto(punto: { lat: number; lng: number }) {
    if (!marcando) return;
    if (marcando.tipo === 'base') ponerBase(punto);
    else void ubicar(marcando.id, punto);
    setMarcando(null);
  }

  function alPin(id: string) {
    if (marcando) return;
    if (!tocados) {
      setAbierta(id);
      return;
    }
    if (tocados.includes(id)) return;
    setTocados([...tocados, id]);
    const f = paradas.find((x) => x.cliente.id === id);
    setAnuncio(`${f ? nombreDe(f) : 'Parada'} queda de número ${tocados.length + 1}.`);
  }

  function mover(f: FilaRuta, i: number, paso: -1 | 1) {
    const j = i + paso;
    if (j < 0 || j >= paradas.length) return;
    const id = f.cliente.id;
    foco.current = `mover-${id}-${paso}`;
    setMejora(null);
    setAnuncio(`${nombreDe(f)} ahora es la parada ${j + 1} de ${paradas.length}.`);
    void guardar((p) => moverParada(p, ids, id, paso));
  }

  function terminarNumerado() {
    const elegidos = tocados ?? [];
    setTocados(null);
    if (elegidos.length === 0) return;
    setMejora(null);
    void guardar((p) => {
      const resto = aplicarOrden(ids, p.orden).filter((id) => !elegidos.includes(id));
      return conOrdenDeHoy(p, [...elegidos, ...resto]);
    });
    setAnuncio('Orden guardado.');
  }

  function porCercania() {
    const r = optimizarRecorrido(ubicadas, { base, circuito });
    if (r.metros >= r.metrosAntes) {
      setMejora(null);
      setAnuncio('El orden actual ya es el más corto que encontramos.');
      return;
    }
    const enMapa = new Set(r.orden);
    const nuevo = [...r.orden, ...ids.filter((id) => !enMapa.has(id))];
    setMejora({ antes: r.metrosAntes, ahora: r.metros, orden: plan?.orden ?? [] });
    setAnuncio('Paradas ordenadas por cercanía.');
    void guardar((p) => conOrdenDeHoy(p, nuevo));
  }

  const sinUbicacion = filas
    .filter((f) => f.cliente.lat === null || f.cliente.lng === null)
    .sort((a, b) => Number(ids.includes(b.cliente.id)) - Number(ids.includes(a.cliente.id)));
  const otros = filas.filter((f) => !ids.includes(f.cliente.id) && coincide(f.texto, consulta));
  const filaAbierta = filas.find((f) => f.cliente.id === abierta) ?? null;
  const mapaListo = estadoMapa === 'listo' || estadoMapa === 'sin_fondo';

  if (contexto && !contexto.ruta_id) {
    return (
      <>
        <h1 className="pagina__titulo">Mapa</h1>
        <p className="pagina__apoyo">El mapa se activa cuando tengas una ruta con clientes.</p>
        <Link to="/" className="boton boton--secundario">
          Volver a la ruta
        </Link>
      </>
    );
  }

  return (
    <>
      <div className="ruta__cabeza">
        <div>
          <h1 className="pagina__titulo">Mapa</h1>
          <p className="pagina__apoyo">{contexto?.ruta_nombre}</p>
        </div>
        <Link to="/" className="boton boton--secundario">
          <Icono id="route" />
          <span>Ver lista de ruta</span>
        </Link>
      </div>

      <p className="solo-lectores" role="status" aria-live="polite">
        {anuncio}
      </p>
      {error ? (
        <p className="banner" role="alert">
          <Icono id="alert" />
          <span>{error}</span>
        </p>
      ) : null}
      {avisos?.length ? (
        <div className="banner" role="alert">
          <Icono id="alert" />
          <span>{avisos.join(' ')}</span>
          <Boton variante="secundario" onClick={() => void db.meta.delete('avisos_mapa')}>
            Entendido
          </Boton>
        </div>
      ) : null}

      <div className="mapa">
        <div className="mapa__zona" ref={zona}>
          {marcando ? (
            <div className="banner mapa__modo" role="status">
              <span>
                {marcando.tipo === 'base'
                  ? 'Toca el mapa en el punto de partida.'
                  : `Toca el mapa donde queda ${marcando.nombre}.`}
              </span>
              <Boton
                variante="secundario"
                onClick={() => {
                  if (centro.current) alPunto(centro.current());
                }}
              >
                Marcar el centro
              </Boton>
              <Boton variante="secundario" onClick={() => setMarcando(null)}>
                Cancelar
              </Boton>
            </div>
          ) : null}
          {tocados ? (
            <div className="banner mapa__modo">
              <span>
                Toca los pines en el orden en que los vas a visitar. Numerados: {tocados.length} de{' '}
                {pines.length}.
              </span>
              <Boton
                variante="secundario"
                disabled={tocados.length === 0}
                onClick={() => setTocados(tocados.slice(0, -1))}
              >
                Deshacer último
              </Boton>
              <Boton onClick={terminarNumerado}>Terminar</Boton>
              <Boton variante="secundario" onClick={() => setTocados(null)}>
                Cancelar
              </Boton>
            </div>
          ) : null}
          {estadoMapa === 'sin_fondo' ? (
            <p className="mapa__aviso" role="status">
              Sin mapa de fondo: se muestran tus paradas
            </p>
          ) : null}
          <SinLienzo>
            <Suspense fallback={<p className="mapa__espera">Cargando el mapa…</p>}>
              {estadoMapa === 'no_disponible' ? (
                <p className="mapa__espera">
                  Este dispositivo no puede dibujar el mapa. La lista funciona igual.
                </p>
              ) : (
                <Lienzo
                  pines={pines}
                  base={base}
                  linea={linea}
                  onPin={alPin}
                  onPunto={alPunto}
                  onEstado={setEstadoMapa}
                  onListo={(c) => (centro.current = c)}
                />
              )}
            </Suspense>
          </SinLienzo>
          <p className="mapa__atribucion">
            <a href="https://openfreemap.org" target="_blank" rel="noopener">
              OpenFreeMap
            </a>{' '}
            <a href="https://www.openmaptiles.org" target="_blank" rel="noopener">
              © OpenMapTiles
            </a>{' '}
            Datos de{' '}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">
              OpenStreetMap
            </a>
          </p>
          <p className="mapa__distancia">
            Recorrido: <strong className="cifra">{distanciaTxt(metros)}</strong> en línea recta
          </p>
        </div>

        <div className="mapa__panel">
          <Tarjeta
            className="ficha__bloque"
            aria-labelledby="mapa-paradas"
            data-tour="mapa-paradas"
          >
            <h2 id="mapa-paradas" className="mas__subtitulo">
              Paradas de hoy ({paradas.length})
            </h2>
            <div className="ficha__acciones" data-tour="mapa-acciones">
              <Boton
                variante="secundario"
                icono="compass"
                disabled={soloLectura || ubicadas.length < 2}
                onClick={porCercania}
              >
                Ordenar por cercanía
              </Boton>
              <Boton
                variante="secundario"
                icono="pin"
                disabled={soloLectura || !mapaListo || pines.length < 2 || tocados !== null}
                onClick={() => {
                  setMarcando(null);
                  setMejora(null);
                  setTocados([]);
                  zona.current?.scrollIntoView({ block: 'start' });
                }}
              >
                Numerar en el mapa
              </Boton>
            </div>
            {mejora ? (
              <div className="banner" role="status">
                <span>
                  En línea recta: antes {distanciaTxt(mejora.antes)}, ahora{' '}
                  {distanciaTxt(mejora.ahora)}.
                </span>
                <Boton
                  variante="secundario"
                  onClick={() => {
                    const orden = mejora.orden;
                    setMejora(null);
                    setAnuncio('Orden anterior restaurado.');
                    void guardar((p) => ({ ...p, orden }));
                  }}
                >
                  Deshacer
                </Boton>
              </div>
            ) : null}
            {!cargando && paradas.length === 0 ? (
              <p className="pagina__apoyo">No hay paradas para hoy. Agrega clientes abajo.</p>
            ) : null}
            <ol className="paradas">
              {paradas.map((f, i) => {
                const nombre = nombreDe(f);
                const id = f.cliente.id;
                const estado = estadoPin(f);
                return (
                  <li key={id} className="parada" data-cliente={id}>
                    <span className="parada__numero cifra">{i + 1}</span>
                    <div className="parada__datos">
                      <button
                        type="button"
                        className="parada__nombre"
                        onClick={() => setAbierta(id)}
                      >
                        {nombre}
                      </button>
                      <p className="pagina__apoyo">
                        {TEXTO_PIN[estado]}
                        {f.cuotaACobrar ? ` · ${pesosTxt(f.montoSugerido)}` : ''}
                        {f.cliente.lat === null ? ' · sin ubicación' : ''}
                      </p>
                    </div>
                    <div className="parada__mover">
                      {([-1, 1] as const).map((paso) => (
                        <button
                          key={paso}
                          type="button"
                          id={`mover-${id}-${paso}`}
                          className="parada__flecha"
                          aria-label={`${paso < 0 ? 'Subir' : 'Bajar'} ${nombre}`}
                          disabled={soloLectura}
                          aria-disabled={paso < 0 ? i === 0 : i === paradas.length - 1}
                          onClick={() => mover(f, i, paso)}
                        >
                          <Icono
                            id="arrow"
                            tamano={20}
                            className={paso < 0 ? 'icono--arriba' : 'icono--abajo'}
                          />
                        </button>
                      ))}
                    </div>
                    <Casilla
                      checked
                      disabled={soloLectura}
                      className="parada__hoy"
                      onChange={() => {
                        setMejora(null);
                        setAnuncio(`${nombre} ya no está en las paradas de hoy.`);
                        void guardar((p) => conSeleccion(p, hoy, f, false));
                      }}
                    >
                      Visitar hoy<span className="solo-lectores">: {nombre}</span>
                    </Casilla>
                  </li>
                );
              })}
            </ol>
          </Tarjeta>

          <Tarjeta className="ficha__bloque" aria-labelledby="mapa-base">
            <h2 id="mapa-base" className="mas__subtitulo">
              Punto de partida
            </h2>
            <p className="pagina__apoyo">
              {base ? `Sales desde ${base.nombre}.` : 'Sin punto de partida: sales de la parada 1.'}
            </p>
            <div className="campo">
              <label className="campo__etiqueta" htmlFor="nombre-base">
                Nombre del punto
              </label>
              <input
                id="nombre-base"
                className="campo__entrada"
                maxLength={80}
                value={nombreBase ?? base?.nombre ?? 'Base'}
                onChange={(e) => setNombreBase(e.target.value)}
                onBlur={() => {
                  const nombre = nombreBase?.trim();
                  if (nombre && base) {
                    void guardar((p) => (p.base ? { ...p, base: { ...p.base, nombre } } : p));
                  }
                }}
              />
            </div>
            <div className="ficha__acciones">
              <Boton
                variante="secundario"
                icono="target"
                disabled={soloLectura}
                onClick={() => void miUbicacion().then((p) => p && ponerBase(p))}
              >
                Salir desde donde estoy
              </Boton>
              <Boton
                variante="secundario"
                disabled={soloLectura || !mapaListo}
                onClick={() => marcar({ tipo: 'base' })}
              >
                Elegir en el mapa
              </Boton>
              {base ? (
                <Boton
                  variante="fantasma"
                  disabled={soloLectura}
                  onClick={() => {
                    setMejora(null);
                    void guardar((p) => ({ ...p, base: null, circuito: false }));
                  }}
                >
                  Quitar
                </Boton>
              ) : null}
            </div>
            <Casilla
              checked={circuito}
              disabled={soloLectura || !base}
              onChange={(e) => {
                const valor = e.target.checked;
                setMejora(null);
                void guardar((p) => ({ ...p, circuito: valor }));
              }}
            >
              Volver al punto de partida
            </Casilla>
          </Tarjeta>

          {sinUbicacion.length > 0 ? (
            <Tarjeta className="ficha__bloque" aria-labelledby="mapa-sin">
              <h2 id="mapa-sin" className="mas__subtitulo">
                Sin ubicación ({sinUbicacion.length})
              </h2>
              <ul className="ficha__lista">
                {sinUbicacion.slice(0, limiteSin).map((f) => {
                  const nombre = nombreDe(f);
                  const id = f.cliente.id;
                  return (
                    <li key={id} className="sin-ubicacion" data-cliente={id}>
                      <strong>{nombre}</strong>
                      <div className="ficha__acciones">
                        <Boton
                          variante="secundario"
                          disabled={soloLectura}
                          aria-label={`Usar mi ubicación actual para ${nombre}`}
                          onClick={() => void miUbicacion().then((p) => p && ubicar(id, p))}
                        >
                          Usar mi ubicación actual
                        </Boton>
                        <Boton
                          variante="secundario"
                          disabled={soloLectura || !mapaListo}
                          aria-label={`Marcar en el mapa a ${nombre}`}
                          onClick={() => marcar({ tipo: 'cliente', id, nombre })}
                        >
                          Marcar en el mapa
                        </Boton>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {sinUbicacion.length > limiteSin ? (
                <Boton variante="secundario" onClick={() => setLimiteSin((l) => l + PAGINA)}>
                  Mostrar más ({sinUbicacion.length - limiteSin})
                </Boton>
              ) : null}
            </Tarjeta>
          ) : null}

          <Tarjeta className="ficha__bloque" aria-labelledby="mapa-otros">
            <h2 id="mapa-otros" className="mas__subtitulo">
              Agregar clientes a hoy
            </h2>
            <div className="campo">
              <label className="campo__etiqueta" htmlFor="buscar-otros">
                Buscar en la ruta
              </label>
              <input
                id="buscar-otros"
                type="search"
                className="campo__entrada"
                autoComplete="off"
                value={consulta}
                onChange={(e) => setConsulta(e.target.value)}
              />
            </div>
            <ul className="ficha__lista">
              {otros.slice(0, PAGINA).map((f) => {
                const nombre = nombreDe(f);
                return (
                  <li key={f.cliente.id}>
                    <Casilla
                      checked={false}
                      disabled={soloLectura}
                      onChange={() => {
                        setMejora(null);
                        setAnuncio(`${nombre} agregado a las paradas de hoy.`);
                        void guardar((p) => conSeleccion(p, hoy, f, true));
                      }}
                    >
                      {nombre}
                    </Casilla>
                  </li>
                );
              })}
            </ul>
            {otros.length === 0 ? (
              <p className="pagina__apoyo">No quedan clientes por agregar.</p>
            ) : null}
            {otros.length > PAGINA ? (
              <p className="pagina__apoyo">Busca por nombre para ver los demás.</p>
            ) : null}
          </Tarjeta>
        </div>
      </div>

      {filaAbierta ? (
        <TarjetaParada
          fila={filaAbierta}
          puedeCorregir={gestion}
          puedeMarcar={mapaListo}
          onCerrar={() => setAbierta(null)}
          onMiUbicacion={() => {
            const id = filaAbierta.cliente.id;
            setAbierta(null);
            void miUbicacion().then((p) => p && ubicar(id, p));
          }}
          onMarcar={() =>
            marcar({ tipo: 'cliente', id: filaAbierta.cliente.id, nombre: nombreDe(filaAbierta) })
          }
        />
      ) : null}
    </>
  );
}
