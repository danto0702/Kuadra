import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useConfig, useOrg } from '../../app/contexto';
import { useSuscripcion } from '../../app/useSuscripcion';
import { buscarClientes } from '../../datos/busqueda';
import { aEntero, pesosTxt } from '../../datos/formato';
import { MENSAJE_CAJA_CERRADA, MENSAJE_PRECIERRE } from '../../datos/operaciones';
import { hoyISO } from '../../datos/reloj';
import type { FilaRuta } from '../../datos/ruta';
import type { SesionCajaServidor } from '../../datos/tipos';
import { interpretarAlternativas } from '../../datos/voz/interpretar';
import type { Intencion } from '../../datos/voz/interpretar';
import { guardarModoVoz, leerModoVoz } from '../../datos/voz/preferencias';
import type { ModoVoz } from '../../datos/voz/preferencias';
import { MENSAJES_VOZ, escuchar, vozDisponible } from '../../datos/voz/reconocimiento';
import type { Escucha } from '../../datos/voz/reconocimiento';
import { Boton, CampoTexto, Hoja } from '../../ui';
import { FormGasto } from '../FormGasto';
import { HojaNovedad } from '../FormNovedad';
import { HojaCobro } from '../HojaCobro';

interface Props {
  filas: readonly FilaRuta[];
  caja: SesionCajaServidor | null;
  /** `registrado`: se guardó algo con lo dicho. */
  onCerrar(registrado: boolean): void;
}

/**
 * Registrar por voz (o escribiendo la misma frase). Aquí solo se entiende la frase: guardar se hace
 * siempre en las hojas de siempre, con un toque. La transcripción vive en memoria y nada más.
 */
export function HojaVoz({ filas, caja, onCerrar }: Props) {
  const config = useConfig();
  const org = useOrg();
  const { soloLectura } = useSuscripcion();
  const [modo, setModo] = useState<ModoVoz | null>(leerModoVoz);
  const [oyendo, setOyendo] = useState(false);
  const [parcial, setParcial] = useState('');
  const [fallo, setFallo] = useState('');
  const [texto, setTexto] = useState('');
  const [intencion, setIntencion] = useState<Intencion | null>(null);
  const [clienteId, setClienteId] = useState('');
  const [monto, setMonto] = useState<number | null>(null);
  const escucha = useRef<Escucha | null>(null);
  const registrado = useRef(false);
  const cerrar = () => onCerrar(registrado.current);
  const anotar = () => {
    registrado.current = true;
  };
  const conVoz = vozDisponible();

  function entender(alternativas: string[]) {
    const r = interpretarAlternativas(alternativas, {
      clientes: filas.map((f) => f.cliente),
      hoy: hoyISO(Date.now(), org?.zona_horaria),
      bancos: config.bancos,
    });
    const i = r.intencion;
    setTexto(r.frase);
    setIntencion(i);
    setClienteId(
      (i.tipo === 'pago' || i.tipo === 'novedad') && i.cliente.certeza === 'seguro'
        ? i.cliente.candidatos[0]!.id
        : '',
    );
    setMonto(i.tipo === 'pago' || i.tipo === 'gasto' ? i.monto : null);
  }

  /** Siempre a partir de un toque. */
  function oir() {
    escucha.current?.cancelar();
    setFallo('');
    setParcial('');
    setIntencion(null);
    escucha.current = escuchar({
      onParcial: setParcial,
      onFinal: (alternativas) => {
        setOyendo(false);
        entender(alternativas);
      },
      onFallo: (f) => {
        setOyendo(false);
        setFallo(MENSAJES_VOZ[f]);
      },
    });
    setOyendo(escucha.current !== null);
    if (!escucha.current) setFallo(MENSAJES_VOZ.no_disponible);
  }

  // Abrir la hoja fue un toque: si ya aceptó usar el micrófono, se escucha de una vez.
  const oirAlAbrir = useRef(oir);
  useEffect(() => {
    if (leerModoVoz() === 'voz' && vozDisponible()) oirAlAbrir.current();
    return () => escucha.current?.cancelar();
  }, []);

  function elegirModo(m: ModoVoz) {
    guardarModoVoz(m);
    setModo(m);
    setFallo('');
    if (m === 'voz' && conVoz) oir();
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    escucha.current?.cancelar();
    setOyendo(false);
    setFallo('');
    if (texto.trim()) entender([texto.trim()]);
  }

  const volver = () => {
    setIntencion(null);
    setClienteId('');
    setMonto(null);
  };

  const fila = filas.find((f) => f.cliente.id === clienteId);
  const nombre = fila ? fila.cliente.apodo || fila.cliente.nombre : '';

  if (intencion && intencion.tipo !== 'no_entendido') {
    if (intencion.tipo !== 'gasto' && !fila) {
      return (
        <Hoja titulo="¿De quién es?" onCerrar={cerrar}>
          <ElegirCliente
            filas={filas}
            intencion={intencion}
            onElegir={setClienteId}
            onVolver={volver}
          />
        </Hoja>
      );
    }
    const sinCaja = !caja
      ? MENSAJE_CAJA_CERRADA
      : caja.estado === 'precerrada'
        ? MENSAJE_PRECIERRE
        : '';
    const impedimento =
      intencion.tipo === 'novedad'
        ? ''
        : soloLectura
          ? 'La cuenta está en solo lectura: no se puede registrar.'
          : sinCaja ||
            (intencion.tipo === 'pago' && (!fila?.credito || fila.saldoTotal <= 0)
              ? `${nombre} no tiene saldo pendiente: no hay qué cobrar.`
              : '');
    if (impedimento) {
      return (
        <Hoja titulo="No se puede registrar" onCerrar={cerrar}>
          <p className="banner" role="alert">
            <span>{impedimento}</span>
          </p>
          <Boton variante="secundario" onClick={volver}>
            Volver
          </Boton>
        </Hoja>
      );
    }
    if (intencion.tipo !== 'novedad' && monto === null) {
      return (
        <Hoja
          titulo={intencion.tipo === 'pago' ? `¿Cuánto pagó ${nombre}?` : '¿Cuánto gastaste?'}
          onCerrar={cerrar}
        >
          <ElegirMonto
            opciones={intencion.opciones}
            avisos={intencion.avisos.map((a) => a.texto)}
            onElegir={setMonto}
          />
        </Hoja>
      );
    }
    if (intencion.tipo === 'pago') {
      return (
        <HojaCobro
          fila={fila!}
          voz={{
            monto: monto!,
            metodo: intencion.metodo,
            banco: intencion.banco,
            avisos: intencion.avisos
              .filter((a) => a.codigo === 'fecha_pasada' || a.codigo === 'monto_interpretado')
              .map((a) => a.texto),
          }}
          onRegistrado={anotar}
          onCerrar={cerrar}
        />
      );
    }
    if (intencion.tipo === 'novedad') {
      return (
        <HojaNovedad
          clienteId={clienteId}
          nombre={nombre}
          voz={{
            tipo: intencion.novedad,
            fecha: intencion.fechaPromesa ?? '',
            nota: intencion.nota,
          }}
          onRegistrado={anotar}
          onCerrar={cerrar}
        />
      );
    }
    return (
      <Hoja titulo="Registrar gasto" onCerrar={cerrar}>
        <FormGasto
          voz={{ categoria: intencion.categoria, monto: monto!, nota: intencion.nota }}
          onRegistrado={anotar}
        />
        <Boton variante="fantasma" onClick={cerrar}>
          Cerrar el gasto
        </Boton>
      </Hoja>
    );
  }

  if (modo === null) {
    return (
      <Hoja titulo="Registrar por voz" onCerrar={cerrar}>
        <p>Antes de usar el micrófono:</p>
        <ul className="voz__lista">
          <li>El micrófono se abre solo cuando tú lo tocas.</li>
          <li>
            Para convertir tu voz en texto, el teléfono puede enviar el audio a Google o Apple.
          </li>
          <li>Kuadra no recibe ni guarda el audio.</li>
          <li>Si prefieres, escribe la frase: hace lo mismo y funciona sin señal.</li>
        </ul>
        <p className="pagina__apoyo">
          <a href="/politica-de-datos/">Política de datos</a>
        </p>
        <div className="hoja__acciones">
          <Boton icono="mic" onClick={() => elegirModo('voz')}>
            Usar el micrófono
          </Boton>
          <Boton variante="secundario" onClick={() => elegirModo('escribir')}>
            Prefiero escribir
          </Boton>
        </div>
      </Hoja>
    );
  }

  const usaMicrofono = modo === 'voz' && conVoz;
  return (
    <Hoja titulo="Registrar por voz" onCerrar={cerrar}>
      {usaMicrofono ? (
        <div className="voz__microfono">
          <button
            type="button"
            className={`voz__boton ${oyendo ? 'voz__boton--oyendo' : ''}`}
            onClick={() => (oyendo ? escucha.current?.detener() : oir())}
          >
            <svg className="icono" width={32} height={32} aria-hidden="true">
              <use href="/iconos.svg#mic" />
            </svg>
            <span>{oyendo ? 'Detener' : 'Hablar'}</span>
          </button>
        </div>
      ) : null}
      {modo === 'voz' && !conVoz ? (
        <p className="banner" role="status">
          <span>{MENSAJES_VOZ.no_disponible}</span>
        </p>
      ) : null}
      <p className="voz__oido" aria-live="polite">
        {oyendo ? parcial || 'Te escucho…' : ''}
      </p>
      {fallo ? (
        <p className="banner" role="alert">
          <span>{fallo}</span>
        </p>
      ) : null}
      {intencion?.tipo === 'no_entendido' ? (
        <p className="banner" role="alert">
          <span>{intencion.motivo}</span>
        </p>
      ) : null}
      <form className="formulario" onSubmit={enviar} noValidate>
        <CampoTexto
          etiqueta={usaMicrofono ? 'O escribe la frase' : 'Escribe la frase'}
          ayuda="Ejemplos: «Ana Díaz pagó 5.000», «don José no estaba», «gasté 10.000 en gasolina»."
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          autoComplete="off"
          enterKeyHint="done"
        />
        <Boton type="submit" variante="secundario" disabled={!texto.trim()}>
          Entender
        </Boton>
      </form>
      <Boton
        variante="fantasma"
        onClick={() => {
          escucha.current?.cancelar();
          setOyendo(false);
          setModo(null);
        }}
      >
        Cambiar entre voz y escritura
      </Boton>
    </Hoja>
  );
}

function ElegirCliente({
  filas,
  intencion,
  onElegir,
  onVolver,
}: {
  filas: readonly FilaRuta[];
  intencion: Extract<Intencion, { tipo: 'pago' | 'novedad' }>;
  onElegir(id: string): void;
  onVolver(): void;
}) {
  const { certeza, candidatos, dicho } = intencion.cliente;
  const [consulta, setConsulta] = useState(certeza === 'ninguno' ? dicho : '');
  const porId = new Map(filas.map((f) => [f.cliente.id, f]));
  const buscados = consulta.trim()
    ? buscarClientes(
        filas.map((f) => f.cliente),
        consulta,
      ).slice(0, 8)
    : [];
  const lista = buscados.length > 0 || certeza === 'ninguno' ? buscados : candidatos;
  return (
    <>
      <p role="status">
        {certeza === 'varios'
          ? 'Hay más de uno parecido. Toca el que es.'
          : certeza === 'dudoso'
            ? 'No estoy seguro. Toca el cliente si es este, o búscalo.'
            : 'No encontré ese cliente en tu ruta. Búscalo.'}
      </p>
      <ul className="voz__clientes">
        {lista.map((c) => {
          const cliente = porId.get(c.id)!.cliente;
          return (
            <li key={c.id}>
              <button type="button" className="voz__cliente" onClick={() => onElegir(c.id)}>
                <strong>{cliente.nombre}</strong>
                <span>
                  {[cliente.apodo, cliente.direccion].filter(Boolean).join(' · ') ||
                    'Sin apodo ni dirección'}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <CampoTexto
        etiqueta="Buscar otro cliente"
        type="search"
        value={consulta}
        onChange={(e) => setConsulta(e.target.value)}
        autoComplete="off"
      />
      <Boton variante="secundario" onClick={onVolver}>
        Volver
      </Boton>
    </>
  );
}

function ElegirMonto({
  opciones,
  avisos,
  onElegir,
}: {
  opciones: number[];
  avisos: string[];
  onElegir(monto: number): void;
}) {
  const [texto, setTexto] = useState('');
  return (
    <form
      className="formulario"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (aEntero(texto) > 0) onElegir(aEntero(texto));
      }}
    >
      {avisos.map((a) => (
        <p key={a} className="banner" role="alert">
          <span>{a}</span>
        </p>
      ))}
      {opciones.map((o) => (
        <Boton key={o} variante="secundario" onClick={() => onElegir(o)}>
          {pesosTxt(o)}
        </Boton>
      ))}
      <CampoTexto
        etiqueta="Valor en pesos"
        inputMode="numeric"
        value={texto}
        onChange={(e) => setTexto(e.target.value.replace(/\D/g, '').slice(0, 10))}
        autoComplete="off"
      />
      <Boton type="submit" disabled={aEntero(texto) <= 0}>
        Continuar
      </Boton>
    </form>
  );
}
