import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router';
import { useApp, useConfig, useOrg } from '../../app/contexto';
import { useSuscripcion } from '../../app/useSuscripcion';
import { duracionTxt, estadoDeRuta, fraseResumen, metaDeRuta } from '../../datos/asistente';
import type { FilaRuta } from '../../datos/ruta';
import type { PagoLocal, PlanVisitas, SesionCajaServidor } from '../../datos/tipos';
import { callar, decir } from '../../datos/voz/habla';
import {
  guardarPlegado,
  guardarSilencio,
  leerPlegado,
  leerSilencio,
} from '../../datos/voz/preferencias';
import { Boton, Icono, Tarjeta } from '../../ui';
import { HojaRecibo } from './HojaRecibo';
import { HojaVoz } from './HojaVoz';
import './asistente.css';

/** «Tu ruta ahora»: el asistente del cobrador, arriba en «Ruta». */
export function TarjetaRuta({
  filas,
  plan,
  pagos,
  hoy,
  caja,
  onCobrar,
}: {
  filas: readonly FilaRuta[];
  plan: PlanVisitas | null;
  pagos: readonly PagoLocal[];
  hoy: string;
  caja: SesionCajaServidor | null;
  onCobrar(f: FilaRuta): void;
}) {
  const { db, contexto } = useApp();
  const config = useConfig();
  const org = useOrg();
  const { soloLectura } = useSuscripcion();
  const navegar = useNavigate();
  const novedades = useLiveQuery(() => db.novedades.toArray(), [db]);
  const [plegada, setPlegada] = useState(leerPlegado);
  const [silencio, setSilencio] = useState(leerSilencio);
  const [dicho, setDicho] = useState('');
  const [hoja, setHoja] = useState<'voz' | 'recibo' | null>(null);
  // Tras registrar algo por voz, se dice el resumen cuando los datos ya cambiaron.
  const [porDecir, setPorDecir] = useState(false);

  const estado = estadoDeRuta({
    filas,
    plan,
    pagos,
    novedades: novedades ?? [],
    hoy,
    zona: org?.zona_horaria,
    meta: metaDeRuta(config, contexto?.ruta_id ?? ''),
  });
  const proximo = estado.pendientes[0];
  const nombre = proximo ? proximo.cliente.apodo || proximo.cliente.nombre : null;
  const frase = fraseResumen(estado, nombre);

  useEffect(() => () => callar(), []);
  useEffect(() => {
    if (!porDecir) return;
    setPorDecir(false);
    setDicho(frase);
    decir(frase);
  }, [porDecir, frase]);

  function alternarSilencio() {
    const v = !silencio;
    setSilencio(v);
    guardarSilencio(v);
    if (v) callar();
  }

  function escucharResumen() {
    setDicho(frase);
    if (!silencio) decir(frase);
  }

  function abrirProximo(f: FilaRuta) {
    const cobrable = caja && caja.estado !== 'precerrada' && !soloLectura && f.saldoTotal > 0;
    if (cobrable && f.credito) onCobrar(f);
    else void navegar(`/clientes/${f.cliente.id}`);
  }

  if (!novedades || !org) return null;
  const n = estado.pendientes.length;
  const titular =
    estado.total === 0
      ? 'Sin visitas hoy'
      : n === 0
        ? 'Terminaste las visitas de hoy'
        : n === 1
          ? 'Falta 1 visita'
          : `Faltan ${n} visitas`;
  const tiempo = n > 0 && estado.minutos !== null ? duracionTxt(estado.minutos) : '';

  return (
    <Tarjeta className="asistente" aria-labelledby="asistente-titulo" data-tour="asistente">
      <div className="asistente__cabeza">
        <h2 id="asistente-titulo" className="asistente__titulo">
          Tu ruta ahora
        </h2>
        <button
          type="button"
          className="asistente__silencio"
          aria-label="Silenciar voz"
          title={silencio ? 'Voz silenciada' : 'Silenciar voz'}
          aria-pressed={silencio}
          onClick={alternarSilencio}
        >
          <Icono id={silencio ? 'speaker-off' : 'speaker'} tamano={20} />
        </button>
        <button
          type="button"
          className="asistente__plegar"
          aria-expanded={!plegada}
          onClick={() => {
            setPlegada(!plegada);
            guardarPlegado(!plegada);
          }}
        >
          {plegada ? 'Mostrar' : 'Ocultar'}
        </button>
      </div>
      <p className="asistente__faltan" data-testid="asistente-faltan">
        {titular}
        {tiempo ? ` · ${tiempo}` : ''}
      </p>
      {plegada ? null : (
        <>
          {estado.total > 0 ? (
            <progress
              className="asistente__avance"
              max={estado.total}
              value={estado.hechas}
              aria-label={`Visitas hechas: ${estado.hechas} de ${estado.total}`}
            />
          ) : null}
          {n > 0 && estado.minutos === null ? (
            <p className="pagina__apoyo">Tu administrador aún no fija el tiempo por visita.</p>
          ) : null}
          {n > 0 && estado.masLento ? (
            <p className="pagina__apoyo">
              Hoy cada visita va en unos {Math.round(estado.ritmo.observado!)} min; la meta es{' '}
              {estado.ritmo.meta} min.
            </p>
          ) : null}
          {proximo ? (
            <button
              type="button"
              className="asistente__proximo"
              onClick={() => abrirProximo(proximo)}
            >
              <span>
                Sigue: <strong>{nombre}</strong>
              </span>
              <Icono id="arrow" />
            </button>
          ) : null}
        </>
      )}
      <div className="asistente__botones">
        <Boton className="asistente__voz" icono="mic" onClick={() => setHoja('voz')}>
          Registrar por voz
        </Boton>
        {plegada ? null : (
          <>
            <Boton variante="secundario" icono="doc" onClick={() => setHoja('recibo')}>
              Generar recibo
            </Boton>
            <Boton variante="secundario" icono="speaker" onClick={escucharResumen}>
              Escuchar
            </Boton>
          </>
        )}
      </div>
      <p className="asistente__dicho" role="status">
        {plegada ? '' : dicho}
      </p>
      {hoja === 'voz' ? (
        <HojaVoz
          filas={filas}
          caja={caja}
          onCerrar={(registrado) => {
            setHoja(null);
            if (registrado && !silencio) setPorDecir(true);
          }}
        />
      ) : null}
      {hoja === 'recibo' ? <HojaRecibo onCerrar={() => setHoja(null)} /> : null}
    </Tarjeta>
  );
}
