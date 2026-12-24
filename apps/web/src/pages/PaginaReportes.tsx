import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { porcentajeBp, rangoPeriodo } from '@kuadra/dominio';
import type { Periodo, Rango } from '@kuadra/dominio';
import { useApp, useOrg } from '../app/contexto';
import { ignorarBloqueo } from '../seguridad/cifradoLocal';
import { esGestion } from '../app/destinos';
import { Envejecimiento } from '../componentes/reportes/Envejecimiento';
import { GraficaRecaudo } from '../componentes/reportes/GraficaRecaudo';
import { HojaExportar } from '../componentes/reportes/HojaExportar';
import { TablaRutas } from '../componentes/reportes/TablaRutas';
import { fechaHoraLegible } from '../datos/comprobante';
import { fechaCorta, pesosTxt } from '../datos/formato';
import {
  esSinRed,
  guardarReporte,
  leerReporte,
  mensajeReporte,
  pedirIndicadores,
} from '../datos/reportes';
import type { Indicadores, ReporteGuardado } from '../datos/reportes';
import { Boton, Icono, Tarjeta } from '../ui';

const PERIODOS: Array<[Periodo, string]> = [
  ['hoy', 'Hoy'],
  ['7_dias', '7 días'],
  ['este_mes', 'Este mes'],
  ['mes_pasado', 'Mes pasado'],
  ['personalizado', 'Personalizado'],
];

export function PaginaReportes() {
  const { contexto } = useApp();
  if (!esGestion(contexto?.rol)) {
    return (
      <>
        <h1 className="pagina__titulo">Reportes</h1>
        <Tarjeta className="vacio">
          <span className="vacio__icono">
            <Icono id="lock" />
          </span>
          <p className="vacio__frase">
            Los reportes y la exportación son solo para administradores y supervisores.
          </p>
          <Link to="/" className="boton boton--secundario">
            Volver a tu ruta
          </Link>
        </Tarjeta>
      </>
    );
  }
  return <Reportes />;
}

interface Vista {
  reporte: ReporteGuardado;
  /** true: es lo guardado en el teléfono porque no hay señal. */
  guardado: boolean;
}

function Reportes() {
  const { api, db, contexto } = useApp();
  const org = useOrg();
  const orgId = contexto!.org_id;
  const perfilId = contexto!.perfil_id;
  const [periodo, setPeriodo] = useState<Periodo>('este_mes');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [rutaId, setRutaId] = useState('');
  const [intento, setIntento] = useState(0);
  const [vista, setVista] = useState<Vista | null>(null);
  const [rutas, setRutas] = useState<ReporteGuardado['rutas']>([]);
  const [cargando, setCargando] = useState(true);
  const [sinDatos, setSinDatos] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportando, setExportando] = useState(false);
  const turno = useRef(0);
  const rutasRef = useRef<ReporteGuardado['rutas']>([]);

  const rango: Rango | null = org
    ? rangoPeriodo(periodo, Date.now(), org.zona_horaria, { desde, hasta })
    : null;
  const inicio = rango?.desde;
  const fin = rango?.hasta;

  useEffect(() => {
    // Cada filtro toma un turno: una respuesta atrasada de un filtro viejo se descarta.
    turno.current += 1;
    const mio = turno.current;
    const vigente = () => turno.current === mio;
    if (!inicio || !fin) {
      setCargando(false);
      return;
    }
    setCargando(true);
    setError(null);
    void (async () => {
      try {
        const datos = await pedirIndicadores(
          api,
          orgId,
          { desde: inicio, hasta: fin },
          rutaId || null,
        );
        if (!vigente()) return;
        if (!rutaId) {
          rutasRef.current = datos.rutas.map((r) => ({ id: r.ruta_id, nombre: r.nombre }));
        } else if (rutasRef.current.length === 0) {
          rutasRef.current = (await leerReporte(db, orgId, perfilId))?.rutas ?? [];
          if (!vigente()) return;
        }
        const reporte: ReporteGuardado = {
          guardado_en: Date.now(),
          periodo,
          ruta_id: rutaId || null,
          ruta_nombre: rutasRef.current.find((r) => r.id === rutaId)?.nombre ?? null,
          rutas: rutasRef.current,
          datos,
        };
        setRutas(rutasRef.current);
        setVista({ reporte, guardado: false });
        setSinDatos(false);
        setCargando(false);
        await guardarReporte(db, orgId, perfilId, reporte);
      } catch (err) {
        if (!vigente()) return;
        if (esSinRed(err)) {
          const reporte = await leerReporte(db, orgId, perfilId);
          if (!vigente()) return;
          if (reporte) {
            rutasRef.current = reporte.rutas;
            setRutas(reporte.rutas);
            setVista({ reporte, guardado: true });
          } else setVista(null);
          setSinDatos(!reporte);
        } else {
          setVista(null);
          setSinDatos(false);
          setError(mensajeReporte(err));
        }
        setCargando(false);
      }
    })().catch(ignorarBloqueo);
    // `periodo` acompaña al rango: dos periodos con las mismas fechas dan el mismo reporte.
  }, [api, db, orgId, perfilId, inicio, fin, rutaId, intento, periodo]);

  useEffect(() => {
    const volver = () => setIntento((n) => n + 1);
    window.addEventListener('online', volver);
    window.addEventListener('offline', volver);
    return () => {
      window.removeEventListener('online', volver);
      window.removeEventListener('offline', volver);
    };
  }, []);

  return (
    <>
      <div className="ruta__cabeza">
        <h1 className="pagina__titulo">Reportes</h1>
        <Boton
          variante="secundario"
          icono="doc"
          onClick={() => setExportando(true)}
          data-tour="reportes-exportar"
        >
          Exportar
        </Boton>
      </div>

      <div
        className="filtros"
        role="group"
        aria-label="Filtros del reporte"
        data-tour="reportes-filtros"
      >
        <label className="campo">
          <span className="campo__etiqueta">Periodo</span>
          <select
            className="campo__entrada"
            value={periodo}
            onChange={(e) => setPeriodo(e.target.value as Periodo)}
          >
            {PERIODOS.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="campo">
          <span className="campo__etiqueta">Ruta</span>
          <select
            className="campo__entrada"
            value={rutaId}
            onChange={(e) => setRutaId(e.target.value)}
          >
            <option value="">Todas</option>
            {rutas.map((r) => (
              <option key={r.id} value={r.id}>
                {r.nombre}
              </option>
            ))}
          </select>
        </label>
        {periodo === 'personalizado' ? (
          <>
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
          </>
        ) : null}
      </div>

      {org && !rango ? (
        <p className="pagina__apoyo" role="status">
          Elige las dos fechas, en orden y de máximo 366 días.
        </p>
      ) : null}
      <p className="solo-lectores" role="status">
        {cargando ? 'Cargando el reporte…' : vista ? 'Reporte actualizado.' : ''}
      </p>
      {cargando && !vista ? <p className="pagina__apoyo">Cargando el reporte…</p> : null}
      {error ? (
        <div className="banner" role="alert">
          <Icono id="alert" />
          <span>{error}</span>
          <Boton variante="secundario" onClick={() => setIntento((n) => n + 1)}>
            Reintentar
          </Boton>
        </div>
      ) : null}
      {sinDatos && !cargando ? (
        <Tarjeta className="vacio">
          <span className="vacio__icono">
            <Icono id="wifi-off" />
          </span>
          <p className="vacio__frase">
            No hay señal y todavía no hay un reporte guardado en este teléfono. Ábrelo una vez con
            conexión y quedará disponible para consultarlo después.
          </p>
        </Tarjeta>
      ) : null}

      {vista ? <Contenido vista={vista} cargando={cargando} zona={org?.zona_horaria} /> : null}

      {exportando ? (
        <HojaExportar
          rutas={rutas}
          rutaInicial={rutaId || null}
          rangoInicial={rango}
          onCerrar={() => setExportando(false)}
        />
      ) : null}
    </>
  );
}

function Cifra({
  titulo,
  valor,
  children,
}: {
  titulo: string;
  valor: string;
  children?: ReactNode;
}) {
  return (
    <div className="kpi">
      <h3 className="kpi__titulo">{titulo}</h3>
      <p className="kpi__valor">{valor}</p>
      {children}
    </div>
  );
}

function Contenido({ vista, cargando, zona }: { vista: Vista; cargando: boolean; zona?: string }) {
  const d: Indicadores = vista.reporte.datos;
  const p = d.periodo;
  const c = d.cartera;
  const rango =
    d.desde === d.hasta ? fechaCorta(d.desde) : `${fechaCorta(d.desde)} a ${fechaCorta(d.hasta)}`;
  return (
    <div className="reportes" aria-busy={cargando}>
      {vista.guardado ? (
        <p className="banner" role="status">
          <Icono id="wifi-off" />
          <span>
            Sin señal: este es el último reporte guardado, del{' '}
            {fechaHoraLegible(new Date(vista.reporte.guardado_en).toISOString(), zona)} (periodo{' '}
            {rango}, {vista.reporte.ruta_nombre ?? 'todas las rutas'}).
          </span>
        </p>
      ) : null}

      <Tarjeta
        className="reportes__bloque"
        aria-labelledby="rep-periodo"
        data-tour="reportes-periodo"
      >
        <h2 id="rep-periodo" className="mas__subtitulo">
          Periodo: {rango}
        </h2>
        <div className="kpis">
          <Cifra titulo="Recaudado" valor={pesosTxt(p.recaudado)}>
            <dl className="datos">
              <dt>Efectivo</dt>
              <dd>{pesosTxt(p.efectivo)}</dd>
              <dt>Digital</dt>
              <dd>{pesosTxt(p.digital)}</dd>
              <dt>Por verificar</dt>
              <dd>{pesosTxt(p.por_verificar)}</dd>
            </dl>
          </Cifra>
          <Cifra titulo="Efectividad" valor={porcentajeBp(p.efectividad_bp)}>
            <dl className="datos">
              <dt>Esperado</dt>
              <dd>{pesosTxt(p.esperado)}</dd>
            </dl>
            <p className="kpi__nota">Lo recaudado frente a las cuotas que vencían.</p>
          </Cifra>
          <Cifra titulo="Resultado estimado" valor={pesosTxt(p.resultado)}>
            <dl className="datos">
              <dt>Intereses recaudados</dt>
              <dd>{pesosTxt(p.intereses)}</dd>
              <dt>Gastos aprobados</dt>
              <dd>{pesosTxt(p.gastos)}</dd>
            </dl>
            <p className="kpi__nota">
              No incluye comisiones bancarias, salarios ni provisión de cartera.
            </p>
          </Cifra>
          <Cifra titulo="Colocado" valor={pesosTxt(p.colocado)}>
            <p className="kpi__nota">
              Capital prestado en {p.creditos_nuevos}{' '}
              {p.creditos_nuevos === 1 ? 'crédito nuevo' : 'créditos nuevos'}.
            </p>
          </Cifra>
        </div>
        <GraficaRecaudo serie={d.serie} />
      </Tarjeta>

      <Tarjeta
        className="reportes__bloque"
        aria-labelledby="rep-cartera"
        data-tour="reportes-cartera"
      >
        <h2 id="rep-cartera" className="mas__subtitulo">
          Cartera hoy
        </h2>
        <p className="pagina__apoyo">
          Es la foto del {fechaCorta(d.hoy)}: no cambia con el periodo que elijas.
        </p>
        <div className="kpis">
          <Cifra titulo="Saldo por cobrar" valor={pesosTxt(c.saldo)}>
            <dl className="datos">
              <dt>Parte de capital</dt>
              <dd>{pesosTxt(c.saldo_capital)}</dd>
              <dt>Créditos activos</dt>
              <dd>{c.creditos}</dd>
              <dt>Clientes</dt>
              <dd>{c.clientes}</dd>
            </dl>
          </Cifra>
          <div className="kpi">
            <h3 className="kpi__titulo">Cartera en riesgo (PAR)</h3>
            <dl className="datos datos--riesgo">
              {c.par.map((x) => (
                <div key={x.dias} className="datos__par">
                  <dt>{x.dias === 0 ? 'Con algún atraso' : `Atraso de más de ${x.dias} días`}</dt>
                  <dd>
                    <strong>{porcentajeBp(x.bp)}</strong> · {pesosTxt(x.capital)}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="kpi__nota">Parte del capital que está en créditos atrasados.</p>
          </div>
        </div>
        <h3 className="reportes__subsubtitulo">Saldo según los días de atraso</h3>
        <Envejecimiento aging={c.aging} />
      </Tarjeta>

      <Tarjeta className="reportes__bloque" aria-labelledby="rep-rutas">
        <h2 id="rep-rutas" className="mas__subtitulo">
          Por ruta
        </h2>
        <TablaRutas rutas={d.rutas} />
      </Tarjeta>
    </div>
  );
}
