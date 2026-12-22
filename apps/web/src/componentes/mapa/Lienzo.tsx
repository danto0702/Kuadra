/** Lienzo de MapLibre. Se carga aparte (React.lazy): es la única parte que trae la librería. */
import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import type { GeoJSONSource, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { EstadoPin } from '../../datos/mapa';
import type { PuntoPartida } from '../../datos/tipos';

export const ESTILO_MAPA =
  import.meta.env.VITE_MAPA_ESTILO ?? 'https://tiles.openfreemap.org/styles/positron';
const ESPERA_ESTILO_MS = 6000;

/** Fondo neutro local: los pines y la línea funcionan sin descargar nada. */
const SIN_FONDO: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'fondo', type: 'background', paint: { 'background-color': '#f2eee0' } }],
};

export interface Pin {
  id: string;
  lat: number;
  lng: number;
  /** Texto del pin: número de parada, o un punto si aún no se ha numerado. */
  numero: string;
  estado: EstadoPin;
  nombre: string;
}

export type EstadoLienzo = 'listo' | 'sin_fondo' | 'no_disponible';

export interface LienzoProps {
  pines: Pin[];
  base: PuntoPartida | null;
  /** Coordenadas [lng, lat] de la línea recta que une las paradas. */
  linea: Array<[number, number]>;
  onPin(id: string): void;
  onPunto(punto: { lat: number; lng: number }): void;
  onEstado(estado: EstadoLienzo): void;
  /** Se entrega una función que devuelve el centro (para marcar sin tocar). */
  onListo(centro: () => { lat: number; lng: number }): void;
}

async function descargarEstilo(): Promise<StyleSpecification | null> {
  const corte = new AbortController();
  const reloj = window.setTimeout(() => corte.abort(), ESPERA_ESTILO_MS);
  try {
    const r = await fetch(ESTILO_MAPA, { signal: corte.signal });
    if (!r.ok) return null;
    const estilo = (await r.json()) as StyleSpecification;
    return estilo.version === 8 && Array.isArray(estilo.layers) ? estilo : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(reloj);
  }
}

function icono(id: string): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'icono pin-mapa__marca');
  svg.setAttribute('aria-hidden', 'true');
  const uso = document.createElementNS(NS, 'use');
  uso.setAttribute('href', `/iconos.svg#${id}`);
  svg.append(uso);
  return svg;
}

function pintarPin(el: HTMLElement, pin: Pin): void {
  el.dataset.pin = pin.id;
  el.dataset.estado = pin.estado;
  el.dataset.numero = pin.numero;
  el.setAttribute('aria-label', pin.nombre);
  const figura = document.createElement('span');
  figura.className = 'pin-mapa__figura';
  figura.textContent = pin.numero;
  el.replaceChildren(figura);
  if (pin.estado !== 'pendiente') el.append(icono(pin.estado === 'cobrado' ? 'check' : 'alert'));
}

export default function Lienzo(props: LienzoProps) {
  const caja = useRef<HTMLDivElement>(null);
  const [mapa, setMapa] = useState<maplibregl.Map | null>(null);
  const [capaLista, setCapaLista] = useState(0);
  const marcadores = useRef(new Map<string, maplibregl.Marker>());
  const marcadorBase = useRef<maplibregl.Marker | null>(null);
  const encuadre = useRef('');
  const avisos = useRef(props);
  avisos.current = props;

  useEffect(() => {
    let vivo = true;
    let instancia: maplibregl.Map | null = null;
    let sinFondo = false;
    let alVolver: (() => void) | null = null;
    const puestos = marcadores.current;
    void descargarEstilo().then((estilo) => {
      if (!vivo || !caja.current) return;
      sinFondo = !estilo;
      try {
        instancia = new maplibregl.Map({
          container: caja.current,
          style: estilo ?? SIN_FONDO,
          center: [-74.08, 4.65],
          zoom: 11,
          // La atribución se muestra siempre como texto propio debajo del mapa.
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
        });
      } catch {
        avisos.current.onEstado('no_disponible'); // sin WebGL
        return;
      }
      const m = instancia;
      let cargado = false;
      m.touchZoomRotate.disableRotation();
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      m.on('style.load', () => {
        cargado = true;
        setCapaLista((n) => n + 1);
        avisos.current.onEstado(sinFondo ? 'sin_fondo' : 'listo');
      });
      m.on('error', () => {
        if (cargado || sinFondo) return; // fallos de teselas sueltas: no importan
        sinFondo = true;
        m.setStyle(SIN_FONDO, { diff: false });
      });
      m.on('click', (e) => {
        if ((e.originalEvent.target as HTMLElement).closest('.maplibregl-marker')) return;
        avisos.current.onPunto({ lat: e.lngLat.lat, lng: e.lngLat.lng });
      });
      alVolver = () => {
        if (!sinFondo) return;
        void descargarEstilo().then((nuevo) => {
          if (!vivo || !nuevo) return;
          sinFondo = false;
          cargado = false;
          m.setStyle(nuevo, { diff: false }); // sin diff: vuelve a avisar style.load
        });
      };
      window.addEventListener('online', alVolver);
      avisos.current.onListo(() => {
        const c = m.getCenter();
        return { lat: c.lat, lng: c.lng };
      });
      setMapa(m);
    });
    return () => {
      vivo = false;
      if (alVolver) window.removeEventListener('online', alVolver);
      puestos.clear();
      marcadorBase.current = null;
      encuadre.current = '';
      instancia?.remove();
    };
  }, []);

  const { pines, base, linea } = props;

  useEffect(() => {
    if (!mapa) return;
    const vivos = new Set(pines.map((p) => p.id));
    for (const [id, m] of marcadores.current) {
      if (vivos.has(id)) continue;
      m.remove();
      marcadores.current.delete(id);
    }
    for (const pin of pines) {
      let m = marcadores.current.get(pin.id);
      if (!m) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'pin-mapa';
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          avisos.current.onPin(pin.id);
        });
        pintarPin(el, pin);
        m = new maplibregl.Marker({ element: el }).setLngLat([pin.lng, pin.lat]).addTo(mapa);
        marcadores.current.set(pin.id, m);
      } else {
        m.setLngLat([pin.lng, pin.lat]);
        pintarPin(m.getElement(), pin);
      }
    }
    marcadorBase.current?.remove();
    marcadorBase.current = null;
    if (base) {
      const el = document.createElement('div');
      el.className = 'pin-base';
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', `Punto de partida: ${base.nombre}`);
      el.append(icono('flag'));
      marcadorBase.current = new maplibregl.Marker({ element: el })
        .setLngLat([base.lng, base.lat])
        .addTo(mapa);
    }
    // Solo se vuelve a encuadrar si cambian las paradas, no al reordenar.
    const clave = [...vivos].sort().join() + (base ? `|${base.lat},${base.lng}` : '');
    if (clave !== encuadre.current) {
      const puntos: Array<[number, number]> = pines.map((p) => [p.lng, p.lat]);
      if (base) puntos.push([base.lng, base.lat]);
      if (puntos.length > 0) {
        const limites = puntos.reduce(
          (b, p) => b.extend(p),
          new maplibregl.LngLatBounds(puntos[0], puntos[0]),
        );
        mapa.fitBounds(limites, { padding: 40, maxZoom: 16, duration: 0 });
      }
      encuadre.current = clave;
    }
  }, [mapa, pines, base]);

  useEffect(() => {
    if (!mapa || capaLista === 0) return;
    const datos = {
      type: 'Feature' as const,
      properties: {},
      geometry: { type: 'LineString' as const, coordinates: linea },
    };
    const fuente = mapa.getSource<GeoJSONSource>('recorrido');
    if (fuente) {
      fuente.setData(datos);
      return;
    }
    mapa.addSource('recorrido', { type: 'geojson', data: datos });
    mapa.addLayer({
      id: 'recorrido',
      type: 'line',
      source: 'recorrido',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#1f1f1f', 'line-width': 3, 'line-dasharray': [2, 2] },
    });
  }, [mapa, capaLista, linea]);

  return (
    <div
      ref={caja}
      className="mapa__lienzo"
      data-testid="lienzo"
      data-puntos-linea={linea.length}
    />
  );
}
