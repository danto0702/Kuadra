import { useEffect, useRef, useState } from 'react';
import { fechaEnZona, rangoPeriodo } from '@kuadra/dominio';
import type { Rango } from '@kuadra/dominio';
import { useApp, useOrg } from '../../app/contexto';
import { fechaHoraLegible } from '../../datos/comprobante';
import { DEFINICIONES } from '../../datos/columnas';
import { descargar } from '../../datos/entrega';
import {
  CONJUNTOS,
  Cancelado,
  descargarConjuntos,
  mensajeReporte,
  pedirIndicadores,
  sinSenal,
} from '../../datos/reportes';
import type { Conjunto, Progreso } from '../../datos/reportes';
import { Boton, Hoja, Icono } from '../../ui';

type Formato = 'excel' | 'csv' | 'pdf';

const FORMATOS: Array<[Formato, string, string]> = [
  ['excel', 'Excel', 'Un archivo con una hoja por cada conjunto.'],
  ['csv', 'CSV', 'Archivos de texto separados por punto y coma. Si son varios, van en un .zip.'],
  ['pdf', 'PDF', 'Resumen de indicadores y cartera, para imprimir o enviar.'],
];

interface Listo {
  blob: Blob;
  nombre: string;
  detalle: string;
}

export function HojaExportar({
  rutas,
  rutaInicial,
  rangoInicial,
  onCerrar,
}: {
  rutas: Array<{ id: string; nombre: string }>;
  rutaInicial: string | null;
  rangoInicial: Rango | null;
  onCerrar(): void;
}) {
  const { api, contexto } = useApp();
  const org = useOrg();
  const zona = org?.zona_horaria ?? 'America/Bogota';
  const [formato, setFormato] = useState<Formato>('excel');
  const [conjuntos, setConjuntos] = useState<Conjunto[]>([...CONJUNTOS]);
  const [porFechas, setPorFechas] = useState(false);
  const [desde, setDesde] = useState(rangoInicial?.desde ?? '');
  const [hasta, setHasta] = useState(rangoInicial?.hasta ?? '');
  const [rutaId, setRutaId] = useState(rutaInicial ?? '');
  const [progreso, setProgreso] = useState<Progreso | 'armando' | null>(null);
  const [mensaje, setMensaje] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState<Listo | null>(null);
  const control = useRef<AbortController | null>(null);
  const ocupado = progreso !== null;
  const conFechas = porFechas || formato === 'pdf';

  // Cerrar la hoja cancela lo que esté en curso.
  useEffect(() => () => control.current?.abort(), []);

  async function exportar(todo: boolean) {
    setError(null);
    setListo(null);
    setMensaje('');
    const fmt = todo ? 'excel' : formato;
    const elegidos = todo ? [...CONJUNTOS] : CONJUNTOS.filter((c) => conjuntos.includes(c));
    let rango: Rango | null = null;
    if (!todo && conFechas) {
      rango = rangoPeriodo('personalizado', Date.now(), zona, { desde, hasta });
      // Para archivos de datos el rango puede ser más largo que un reporte.
      if (fmt !== 'pdf' && desde && hasta && desde <= hasta) rango = { desde, hasta };
      if (!rango) {
        setError(
          fmt === 'pdf'
            ? 'Elige dos fechas en orden, de máximo 366 días.'
            : 'Elige las dos fechas, en orden.',
        );
        return;
      }
    }
    if (fmt !== 'pdf' && elegidos.length === 0) {
      setError('Elige al menos un conjunto.');
      return;
    }
    if (sinSenal()) {
      setError('No hay señal. Para exportar necesitas conexión.');
      return;
    }
    const orgId = contexto!.org_id;
    const ruta = todo ? null : rutaId || null;
    const marca = fechaEnZona(Date.now(), zona);
    const c = new AbortController();
    control.current = c;
    setProgreso('armando');
    const seguir = () => {
      if (c.signal.aborted) throw new Cancelado();
    };
    try {
      let archivo: { blob: Blob; nombre: string };
      let detalle: string;
      if (fmt === 'pdf') {
        const [datos, pdf] = await Promise.all([
          pedirIndicadores(api, orgId, rango!, ruta),
          import('../../datos/pdf'),
        ]);
        seguir();
        archivo = {
          blob: pdf.pdfResumen(datos, {
            negocio: contexto!.org_nombre,
            ruta: rutas.find((r) => r.id === ruta)?.nombre ?? 'Todas las rutas',
            emitido: fechaHoraLegible(new Date().toISOString(), zona),
          }),
          nombre: `kuadra-resumen-${marca}.pdf`,
        };
        detalle = 'Resumen en PDF';
      } else {
        const partes = await descargarConjuntos(
          api,
          {
            orgId,
            conjuntos: elegidos,
            desde: rango?.desde ?? null,
            hasta: rango?.hasta ?? null,
            rutaId: ruta,
          },
          { senal: c.signal, alAvanzar: setProgreso },
        );
        seguir();
        setProgreso('armando');
        archivo =
          fmt === 'csv'
            ? (await import('../../datos/csv')).archivoCsv(partes, marca)
            : await (await import('../../datos/excel')).archivoExcel(partes, zona, marca);
        const filas = partes.reduce((s, p) => s + p.filas.length, 0);
        detalle = `${partes.length} ${partes.length === 1 ? 'conjunto' : 'conjuntos'}, ${filas} filas`;
      }
      seguir();
      descargar(archivo.blob, archivo.nombre);
      setListo({ ...archivo, detalle });
      setMensaje(`Archivo listo: ${archivo.nombre}. ${detalle}.`);
    } catch (err) {
      if (err instanceof Cancelado) setMensaje('Exportación cancelada. No se creó ningún archivo.');
      else {
        setError(`${mensajeReporte(err)} No se creó ningún archivo.`);
      }
    } finally {
      control.current = null;
      setProgreso(null);
    }
  }

  return (
    <Hoja titulo="Exportar información" onCerrar={onCerrar}>
      <p className="banner" role="note">
        <Icono id="shield" />
        <span>
          Estos archivos llevan datos personales de tus clientes. Guárdalos con cuidado y
          compártelos solo con quien deba verlos.
        </span>
      </p>

      <fieldset className="opciones" disabled={ocupado}>
        <legend className="campo__etiqueta">Formato</legend>
        {FORMATOS.map(([valor, titulo, ayuda]) => (
          <label key={valor} className={`opcion ${formato === valor ? 'opcion--activa' : ''}`}>
            <input
              type="radio"
              name="formato"
              value={valor}
              aria-label={titulo}
              checked={formato === valor}
              onChange={() => setFormato(valor)}
            />
            <span className="opcion__titulo">{titulo}</span>
            <span className="opcion__ayuda">{ayuda}</span>
          </label>
        ))}
      </fieldset>

      {formato !== 'pdf' ? (
        <fieldset className="conjuntos" disabled={ocupado}>
          <legend className="campo__etiqueta">Qué incluir</legend>
          {CONJUNTOS.map((c) => (
            <label key={c} className="conjuntos__opcion">
              <input
                type="checkbox"
                checked={conjuntos.includes(c)}
                onChange={(e) =>
                  setConjuntos((l) => (e.target.checked ? [...l, c] : l.filter((x) => x !== c)))
                }
              />
              <span>{DEFINICIONES[c].nombre}</span>
            </label>
          ))}
        </fieldset>
      ) : null}

      <fieldset className="opciones" disabled={ocupado}>
        <legend className="campo__etiqueta">Fechas</legend>
        {formato !== 'pdf' ? (
          <>
            <div className="opciones opciones--fila">
              <label className="conjuntos__opcion">
                <input
                  type="radio"
                  name="fechas"
                  checked={!porFechas}
                  onChange={() => setPorFechas(false)}
                />
                <span>Todo el historial</span>
              </label>
              <label className="conjuntos__opcion">
                <input
                  type="radio"
                  name="fechas"
                  checked={porFechas}
                  onChange={() => setPorFechas(true)}
                />
                <span>Entre dos fechas</span>
              </label>
            </div>
            <p className="campo__ayuda">
              Las fechas solo filtran pagos, gastos, cierres y movimientos de caja.
            </p>
          </>
        ) : null}
        {conFechas ? (
          <div className="fechas">
            <label className="campo">
              <span className="campo__etiqueta">Desde</span>
              <input
                type="date"
                className="campo__entrada"
                value={desde}
                onChange={(e) => setDesde(e.target.value)}
              />
            </label>
            <label className="campo">
              <span className="campo__etiqueta">Hasta</span>
              <input
                type="date"
                className="campo__entrada"
                value={hasta}
                onChange={(e) => setHasta(e.target.value)}
              />
            </label>
          </div>
        ) : null}
      </fieldset>

      <div className="campo">
        <label className="campo__etiqueta" htmlFor="exportar-ruta">
          Ruta a exportar
        </label>
        <select
          id="exportar-ruta"
          className="campo__entrada"
          value={rutaId}
          disabled={ocupado}
          onChange={(e) => setRutaId(e.target.value)}
        >
          <option value="">Todas las rutas</option>
          {rutas.map((r) => (
            <option key={r.id} value={r.id}>
              {r.nombre}
            </option>
          ))}
        </select>
      </div>

      <p className="exportar__estado" role="status" aria-live="polite">
        {progreso === 'armando'
          ? 'Armando el archivo…'
          : progreso
            ? `Descargando ${DEFINICIONES[progreso.conjunto].nombre} (${progreso.indice} de ${progreso.total}): ${progreso.filas} filas…`
            : mensaje}
      </p>
      {error ? (
        <p className="campo__error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="hoja__acciones">
        {ocupado ? (
          <Boton variante="secundario" onClick={() => control.current?.abort()}>
            Cancelar exportación
          </Boton>
        ) : (
          <>
            {listo ? (
              <Boton variante="secundario" onClick={() => descargar(listo.blob, listo.nombre)}>
                Descargar de nuevo
              </Boton>
            ) : null}
            <Boton icono="doc" onClick={() => void exportar(false)}>
              Exportar
            </Boton>
            <Boton variante="secundario" onClick={() => void exportar(true)}>
              Exportar todo
            </Boton>
            <p className="campo__ayuda">
              "Exportar todo" crea un Excel con los siete conjuntos, de todas las rutas y sin límite
              de fechas.
            </p>
          </>
        )}
      </div>
    </Hoja>
  );
}
