import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { AvisoError } from '../componentes/SinSenal';
import { ErrorApi } from '../datos/api';
import { fechaCorta, pesosTxt } from '../datos/formato';
import { fechaHora } from '../datos/soporte';
import type {
  CajaSoporte,
  ClienteSoporte,
  FichaSoporte,
  IngresoSoporte,
  MovimientoHistorial,
  ResumenSoporte,
  SoporteVigente,
} from '../datos/soporte';
import { Boton, CampoTexto, Tarjeta } from '../ui';
import { Cargando, HojaAccion, mensajePanel, useConsulta, usePanel } from './comunes';

const AVISO_INGRESO = 'El ingreso queda registrado y la empresa lo verá con fecha y hora.';

/** Los errores de permiso de soporte ya vienen explicados por el servidor. */
const mensajeSoporte = (err: unknown) =>
  err instanceof ErrorApi && err.codigo === '42501' ? `${err.message}.` : mensajePanel(err);

/** Tarjeta de la ficha de empresa. */
export function TarjetaSoporte({ orgId }: { orgId: string }) {
  const { api, enLinea } = usePanel();
  const navigate = useNavigate();
  const { datos, error, cargar } = useConsulta<SoporteVigente[]>('plataforma_soporte', {
    p_org_id: orgId,
  });
  const [confirmando, setConfirmando] = useState(false);
  const permiso = datos?.[0];
  return (
    <Tarjeta className="ficha__bloque" aria-labelledby="det-soporte">
      <h2 id="det-soporte" className="mas__subtitulo">
        Soporte
      </h2>
      <Cargando error={error} vacio={!datos} onReintentar={() => void cargar()} />
      {datos && !permiso ? (
        <p className="pagina__apoyo">
          La empresa no ha autorizado el acceso. Para pedirlo, dile a su administrador que entre a
          Configuración → Soporte.
        </p>
      ) : null}
      {permiso ? (
        <>
          <p>Motivo: {permiso.motivo}</p>
          <p className="pagina__apoyo">Vence el {fechaHora(permiso.hasta)}</p>
          <div className="ficha__acciones">
            <Boton disabled={!enLinea} onClick={() => setConfirmando(true)}>
              Entrar a ver
            </Boton>
          </div>
        </>
      ) : null}
      {confirmando ? (
        <HojaAccion
          titulo="Entrar a ver"
          accion="Entrar"
          onCerrar={() => setConfirmando(false)}
          onConfirmar={async () => {
            const ingreso = await api.rpc<IngresoSoporte>('soporte_entrar', { p_org_id: orgId });
            void navigate(`/plataforma/empresas/${orgId}/soporte`, { state: { ingreso } });
          }}
        >
          <p>{AVISO_INGRESO} Solo podrás mirar, sin cambiar nada.</p>
        </HojaAccion>
      ) : null}
    </Tarjeta>
  );
}

const VISTAS = [
  ['resumen', 'Resumen'],
  ['clientes', 'Clientes'],
  ['cajas', 'Cajas'],
  ['historial', 'Historial'],
] as const;
type Vista = (typeof VISTAS)[number][0];

export function PaginaSoporte() {
  const { id = '' } = useParams();
  const { api, enLinea } = usePanel();
  const estado = useLocation().state as { ingreso?: IngresoSoporte } | null;
  const [ingreso, setIngreso] = useState<IngresoSoporte | null>(() =>
    estado?.ingreso && Date.parse(estado.ingreso.ingreso_vence) > Date.now()
      ? estado.ingreso
      : null,
  );
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [vista, setVista] = useState<Vista>('resumen');

  const perdido = useCallback((mensaje: string) => {
    setIngreso(null);
    setAviso(mensaje);
  }, []);

  // Al vencer la hora se retira de la pantalla todo lo consultado.
  useEffect(() => {
    if (!ingreso) return;
    const falta = Date.parse(ingreso.ingreso_vence) - Date.now();
    const reloj = setTimeout(
      () => perdido('Se cumplió la hora de este ingreso.'),
      Math.max(0, falta),
    );
    return () => clearTimeout(reloj);
  }, [ingreso, perdido]);

  async function entrar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setAviso(null);
    try {
      setIngreso(await api.rpc<IngresoSoporte>('soporte_entrar', { p_org_id: id }));
    } catch (err) {
      setAviso(mensajeSoporte(err));
    }
    setOcupado(false);
  }

  return (
    <>
      <Link to={`/plataforma/empresas/${id}`} className="enlace-plan">
        Volver a la empresa
      </Link>
      <h1 className="pagina__titulo">Soporte</h1>
      {ingreso ? (
        <>
          <p className="banner soporte__aviso" role="status" data-testid="aviso-soporte">
            <span>
              Solo lectura · la empresa ve este ingreso · vence {fechaHora(ingreso.ingreso_vence)}
            </span>
          </p>
          <div className="soporte__vistas" role="group" aria-label="Vistas de soporte">
            {VISTAS.map(([clave, etiqueta]) => (
              <Boton
                key={clave}
                variante={vista === clave ? 'primario' : 'secundario'}
                aria-pressed={vista === clave}
                onClick={() => setVista(clave)}
              >
                {etiqueta}
              </Boton>
            ))}
          </div>
          {vista === 'resumen' ? <VistaResumen orgId={id} onPerdido={perdido} /> : null}
          {vista === 'clientes' ? <VistaClientes orgId={id} onPerdido={perdido} /> : null}
          {vista === 'cajas' ? <VistaCajas orgId={id} onPerdido={perdido} /> : null}
          {vista === 'historial' ? <VistaHistorial orgId={id} onPerdido={perdido} /> : null}
        </>
      ) : (
        <Tarjeta className="ficha__bloque">
          <AvisoError texto={aviso} />
          <p>{AVISO_INGRESO}</p>
          <form className="ficha__acciones" onSubmit={(e) => void entrar(e)}>
            <Boton type="submit" cargando={ocupado} disabled={!enLinea}>
              Volver a entrar
            </Boton>
          </form>
        </Tarjeta>
      )}
    </>
  );
}

interface PropsVista {
  orgId: string;
  onPerdido(mensaje: string): void;
}

/** Consulta de soporte: solo en memoria, se descarta al salir de la vista. */
function useVista<T>(
  { orgId, onPerdido }: PropsVista,
  vista: string,
  extra: { p_id?: string; p_busqueda?: string } = {},
) {
  const { api, enLinea } = usePanel();
  const [datos, setDatos] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);
  const { p_id, p_busqueda } = extra;
  useEffect(() => {
    if (!enLinea) return;
    let vivo = true;
    setDatos(null);
    setError(null);
    api
      .rpc<T>('soporte_ver', { p_org_id: orgId, p_vista: vista, p_id, p_busqueda })
      .then((d) => vivo && setDatos(d))
      .catch((err: unknown) => {
        if (!vivo) return;
        if (err instanceof ErrorApi && err.codigo === '42501') onPerdido(mensajeSoporte(err));
        else setError(mensajePanel(err));
      });
    return () => {
      vivo = false;
    };
  }, [api, enLinea, orgId, vista, p_id, p_busqueda, intento, onPerdido]);
  const estado = (
    <Cargando error={error} vacio={!datos} onReintentar={() => setIntento((n) => n + 1)} />
  );
  return { datos, estado };
}

function Lista({ titulo, filas, vacio }: { titulo: string; filas: string[]; vacio: string }) {
  return (
    <Tarjeta className="ficha__bloque" aria-label={titulo}>
      <h2 className="mas__subtitulo">{titulo}</h2>
      {filas.length === 0 ? (
        <p className="pagina__apoyo">{vacio}</p>
      ) : (
        <ul className="ficha__lista">
          {filas.map((f, i) => (
            <li key={i} className="ficha__fila soporte__fila">
              <span>{f}</span>
            </li>
          ))}
        </ul>
      )}
    </Tarjeta>
  );
}

const fecha = (iso: string) => fechaCorta(iso.slice(0, 10));
const cifra = (n: number | null) => (n === null ? '—' : pesosTxt(n));
const texto = (t: string) => t.replace(/_/g, ' ');

function VistaResumen(props: PropsVista) {
  const { datos, estado } = useVista<ResumenSoporte>(props, 'resumen');
  if (!datos) return estado;
  return (
    <div className="soporte__rejilla">
      <Lista
        titulo="Rutas"
        vacio="Sin rutas."
        filas={datos.rutas.map(
          (r) =>
            `${r.nombre} · ${r.activa ? 'activa' : 'inactiva'} · ${r.cobrador ?? 'sin cobrador'} · ${r.clientes} clientes`,
        )}
      />
      <Lista
        titulo="Personas"
        vacio="Sin personas."
        filas={datos.personas.map(
          (p) =>
            `${p.nombre} (${p.usuario}) · ${p.rol === 'admin' ? 'administrador' : p.rol} · ${p.activo ? 'activa' : 'inactiva'}`,
        )}
      />
      <Lista
        titulo="Cajas sin cerrar"
        vacio="No hay cajas abiertas."
        filas={datos.cajas_abiertas.map((c) => `${c.ruta} · ${fecha(c.fecha)} · ${c.estado}`)}
      />
      <Lista
        titulo="Pagos digitales por verificar"
        vacio=""
        filas={[`${datos.por_verificar.cantidad} pagos · ${pesosTxt(datos.por_verificar.monto)}`]}
      />
    </div>
  );
}

function VistaClientes(props: PropsVista) {
  const [busqueda, setBusqueda] = useState('');
  const [buscado, setBuscado] = useState<string | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [falta, setFalta] = useState<string>();

  function buscar(e: FormEvent) {
    e.preventDefault();
    if (busqueda.trim().length < 2) {
      setFalta('Escribe al menos 2 letras.');
      return;
    }
    setFalta(undefined);
    setAbierto(null);
    setBuscado(busqueda.trim());
  }

  return (
    <>
      <form className="panel__fila" onSubmit={buscar} noValidate role="search">
        <CampoTexto
          etiqueta="Nombre o apodo del cliente"
          autoComplete="off"
          value={busqueda}
          error={falta}
          onChange={(e) => setBusqueda(e.target.value)}
        />
        <Boton type="submit">Buscar</Boton>
      </form>
      {abierto ? (
        <Ficha {...props} clienteId={abierto} onVolver={() => setAbierto(null)} />
      ) : buscado ? (
        <Resultados {...props} busqueda={buscado} onAbrir={setAbierto} />
      ) : null}
    </>
  );
}

function Resultados({
  busqueda,
  onAbrir,
  ...props
}: PropsVista & { busqueda: string; onAbrir(id: string): void }) {
  const { datos, estado } = useVista<ClienteSoporte[]>(props, 'clientes', {
    p_busqueda: busqueda,
  });
  if (!datos) return estado;
  if (datos.length === 0) return <p className="pagina__apoyo">No encontramos clientes.</p>;
  return (
    <ul className="panel__lista">
      {datos.map((c) => (
        <Tarjeta key={c.id} como="li" className="panel__item">
          <span>
            <strong>{c.nombre}</strong>
          </span>
          <span className="pagina__apoyo">
            {c.ruta} · {c.creditos_vigentes} créditos vigentes
            {c.bloqueado ? ' · bloqueado' : ''}
          </span>
          <Boton
            variante="secundario"
            aria-label={`Ver ficha de ${c.nombre}`}
            onClick={() => onAbrir(c.id)}
          >
            Ver ficha
          </Boton>
        </Tarjeta>
      ))}
    </ul>
  );
}

function Ficha({
  clienteId,
  onVolver,
  ...props
}: PropsVista & { clienteId: string; onVolver(): void }) {
  const { datos, estado } = useVista<FichaSoporte>(props, 'cliente', { p_id: clienteId });
  return (
    <>
      <div className="ficha__acciones">
        <Boton variante="secundario" onClick={onVolver}>
          Volver a los resultados
        </Boton>
      </div>
      {datos ? (
        <>
          <h2 className="mas__subtitulo">{datos.nombre}</h2>
          <p className="pagina__apoyo">
            {datos.ruta}
            {datos.bloqueado ? ' · bloqueado' : ''}
          </p>
          {datos.creditos.length === 0 ? <p className="pagina__apoyo">Sin créditos.</p> : null}
          {datos.creditos.map((c) => (
            <div key={c.id} className="soporte__rejilla">
              <Lista
                titulo={`Crédito del ${fecha(c.fecha_inicio)}`}
                vacio=""
                filas={[
                  `Total ${pesosTxt(c.total)} · saldo ${pesosTxt(c.saldo)} · ${texto(c.estado)}`,
                ]}
              />
              <Lista
                titulo="Cuotas"
                vacio="Sin cuotas."
                filas={c.cuotas.map(
                  (q) =>
                    `${q.numero}. ${fecha(q.vencimiento)} · ${pesosTxt(q.valor)} · falta ${pesosTxt(q.saldo)} · ${q.estado}`,
                )}
              />
              <Lista
                titulo="Pagos"
                vacio="Sin pagos."
                filas={c.pagos.map(
                  (p) =>
                    `${fechaHora(p.fecha)} · ${pesosTxt(p.monto)} · ${p.metodo} · ${texto(p.estado)}`,
                )}
              />
            </div>
          ))}
        </>
      ) : (
        estado
      )}
    </>
  );
}

function VistaCajas(props: PropsVista) {
  const { datos, estado } = useVista<CajaSoporte[]>(props, 'cajas');
  if (!datos) return estado;
  return (
    <Lista
      titulo="Últimas cajas"
      vacio="Sin cajas."
      filas={datos.map(
        (c) =>
          `${fecha(c.fecha)} · ${c.ruta} · ${c.estado} · base ${pesosTxt(c.base_inicial)} · esperado ${cifra(c.efectivo_esperado)} · contado ${cifra(c.efectivo_contado)} · diferencia ${cifra(c.diferencia)}`,
      )}
    />
  );
}

function VistaHistorial(props: PropsVista) {
  const { datos, estado } = useVista<MovimientoHistorial[]>(props, 'historial');
  if (!datos) return estado;
  return (
    <Lista
      titulo="Últimos movimientos"
      vacio="Sin movimientos."
      filas={datos.map(
        // El servidor aún devuelve el nombre con la grafía anterior de la marca.
        (m) =>
          `${fechaHora(m.fecha)} · ${m.actor === 'PascalIA' ? 'PascaliA' : m.actor} · ${texto(m.accion)} · ${texto(m.tabla)}`,
      )}
    />
  );
}
