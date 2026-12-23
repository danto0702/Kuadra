import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { uuidv7 } from '@kuadra/dominio';
import { AvisoError } from '../componentes/SinSenal';
import { aEntero, pesosTxt } from '../datos/formato';
import type { DetalleEmpresa as Detalle, Plan, Precio, Servicio } from '../datos/plataforma';
import { ETIQUETA_ESTADO } from '../datos/textos';
import type { Ciclo } from '../datos/suscripcion';
import { Boton, CampoSelect, CampoTexto, Casilla, Hoja, Tarjeta } from '../ui';
import { Cargando, dia, HojaAccion, mensajePanel, useConsulta, usePanel } from './comunes';
import { HojaEnlace } from './HojaEnlace';
import type { EnlaceListo } from './HojaEnlace';
import { ListaPagos } from './Pagos';
import { TarjetaSoporte } from './Soporte';

type Abierta = 'pago' | 'ajustar' | 'suspender' | null;

export function DetalleEmpresa() {
  const { id = '' } = useParams();
  const { api, enLinea } = usePanel();
  const { datos, error, cargar } = useConsulta<Detalle>('plataforma_organizacion', {
    p_org_id: id,
  });
  const planes = useConsulta<Plan[]>('plataforma_planes');
  const [abierta, setAbierta] = useState<Abierta>(null);
  const [enlace, setEnlace] = useState<EnlaceListo | null>(null);
  const [errorEnlace, setErrorEnlace] = useState<string | null>(null);

  async function enlaceClave(d: Detalle) {
    setErrorEnlace(null);
    try {
      const e = await api.enlace({ accion: 'enlace_clave', org_id: id });
      setEnlace({
        ...e,
        accion: 'enlace_clave',
        persona: d.admin_nombre ?? '',
        empresa: d.nombre,
      });
    } catch (err) {
      setErrorEnlace(mensajePanel(err));
    }
  }

  const s = datos?.suscripcion;
  const suspendida = s?.estado === 'suspendida';
  return (
    <>
      <Link to="/plataforma/empresas" className="enlace-plan">
        Volver a empresas
      </Link>
      <h1 className="pagina__titulo">{datos?.nombre ?? 'Empresa'}</h1>
      <Cargando error={error} vacio={!datos} onReintentar={() => void cargar()} />
      {datos && s ? (
        <>
          <Tarjeta className="ficha__bloque" aria-label="Cuenta">
            <p>
              {datos.admin_nombre ?? 'Sin administrador'} · {datos.admin_correo ?? 'sin correo'}
            </p>
            <p>
              <strong>{ETIQUETA_ESTADO[s.estado]}</strong> · {s.plan.nombre}
              {s.ciclo ? ` ${s.ciclo}` : ''} · hasta {dia(s.vigente_hasta)}
            </p>
            <p className="pagina__apoyo">
              {s.rutas_activas} de {s.rutas_limite} rutas · {datos.usuarios} usuarios · creada el{' '}
              {dia(datos.creada_en)}
              {datos.precio_pactado !== null
                ? ` · precio pactado ${pesosTxt(datos.precio_pactado)} hasta ${dia(datos.precio_pactado_hasta)}`
                : ''}
            </p>
            <div className="ficha__acciones">
              <Boton disabled={!enLinea || !planes.datos} onClick={() => setAbierta('pago')}>
                Registrar pago
              </Boton>
              <Boton
                variante="secundario"
                disabled={!enLinea || !planes.datos}
                onClick={() => setAbierta('ajustar')}
              >
                Ajustar suscripción
              </Boton>
              <Boton
                variante="secundario"
                disabled={!enLinea}
                onClick={() => void enlaceClave(datos)}
              >
                Enlace para cambiar contraseña
              </Boton>
              <Boton
                variante={suspendida ? 'secundario' : 'peligro'}
                disabled={!enLinea}
                onClick={() => setAbierta('suspender')}
              >
                {suspendida ? 'Reactivar' : 'Suspender'}
              </Boton>
            </div>
            <AvisoError texto={errorEnlace} />
          </Tarjeta>

          <Tarjeta className="ficha__bloque" aria-labelledby="det-pagos">
            <h2 id="det-pagos" className="mas__subtitulo">
              Pagos
            </h2>
            {datos.pagos.length ? (
              <ListaPagos pagos={datos.pagos} onCambio={cargar} />
            ) : (
              <p className="pagina__apoyo">Sin pagos.</p>
            )}
          </Tarjeta>

          <TarjetaSoporte orgId={id} />

          <ServiciosEmpresa orgId={id} servicios={datos.servicios} recargar={cargar} />

          <Tarjeta className="ficha__bloque" aria-labelledby="det-eventos">
            <h2 id="det-eventos" className="mas__subtitulo">
              Actividad de la plataforma
            </h2>
            {datos.eventos.length === 0 ? (
              <p className="pagina__apoyo">Sin eventos.</p>
            ) : (
              <ul className="ficha__lista">
                {datos.eventos.map((e) => (
                  <li key={e.id} className="ficha__fila">
                    <span>
                      {dia(e.creado_en)} · {e.accion.replace(/_/g, ' ')}
                      {typeof e.datos.motivo === 'string' ? ` · ${e.datos.motivo}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Tarjeta>

          {abierta === 'pago' && planes.datos ? (
            <HojaPago
              empresa={datos}
              planes={planes.datos}
              onCerrar={() => setAbierta(null)}
              recargar={cargar}
            />
          ) : null}
          {abierta === 'ajustar' && planes.datos ? (
            <HojaAjuste
              empresa={datos}
              planes={planes.datos}
              onCerrar={() => setAbierta(null)}
              recargar={cargar}
            />
          ) : null}
          {abierta === 'suspender' ? (
            <HojaAccion
              titulo={`${suspendida ? 'Reactivar' : 'Suspender'} ${datos.nombre}`}
              accion={suspendida ? 'Reactivar empresa' : 'Suspender empresa'}
              motivo
              peligro={!suspendida}
              onCerrar={() => setAbierta(null)}
              onConfirmar={async (motivo) => {
                await api.rpc('plataforma_suspender', {
                  p_org_id: id,
                  p_suspender: !suspendida,
                  p_motivo: motivo,
                });
                await cargar();
              }}
            >
              <p>
                {suspendida
                  ? 'La empresa vuelve a tener acceso.'
                  : 'Nadie de la empresa podrá entrar. Úsalo solo por abuso o si lo piden.'}
              </p>
            </HojaAccion>
          ) : null}
        </>
      ) : null}
      {enlace ? <HojaEnlace enlace={enlace} onCerrar={() => setEnlace(null)} /> : null}
    </>
  );
}

interface PropsHoja {
  empresa: Detalle;
  planes: Plan[];
  onCerrar(): void;
  recargar(): Promise<void>;
}

function HojaPago({ empresa, planes, onCerrar, recargar }: PropsHoja) {
  const { api, enLinea } = usePanel();
  const s = empresa.suscripcion;
  const id = useRef(uuidv7());
  const [plan, setPlan] = useState(s.plan.codigo);
  const [ciclo, setCiclo] = useState<Ciclo>(s.ciclo ?? 'mensual');
  const [adicionales, setAdicionales] = useState(String(s.rutas_adicionales));
  const [monto, setMonto] = useState<string | null>(null);
  const [medio, setMedio] = useState('Nequi');
  const [referencia, setReferencia] = useState('');
  const [motivo, setMotivo] = useState('');
  const [precio, setPrecio] = useState<Precio | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [faltaMotivo, setFaltaMotivo] = useState<string>();
  const [ocupado, setOcupado] = useState(false);
  const extra = aEntero(adicionales);

  useEffect(() => {
    let vivo = true;
    setPrecio(null);
    setError(null);
    api
      .rpc<Precio>('calcular_precio', {
        p_org_id: s.org_id,
        p_plan: plan,
        p_ciclo: ciclo,
        p_rutas_adicionales: extra,
      })
      .then((p) => vivo && setPrecio(p))
      .catch((err: unknown) => vivo && setError(mensajePanel(err)));
    return () => {
      vivo = false;
    };
  }, [api, s.org_id, plan, ciclo, extra]);

  const valor = monto === null ? (precio?.total ?? 0) : aEntero(monto);
  const difiere = precio !== null && valor !== precio.total;

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (difiere && !motivo.trim()) {
      setFaltaMotivo('El monto es distinto del calculado: escribe el motivo.');
      return;
    }
    setOcupado(true);
    setError(null);
    try {
      await api.rpc('plataforma_registrar_pago', {
        p: {
          id: id.current,
          org_id: s.org_id,
          plan,
          ciclo,
          rutas_adicionales: extra,
          monto: valor,
          medio: medio.trim(),
          referencia: referencia.trim(),
          motivo: motivo.trim() || null,
        },
      });
      await recargar();
      onCerrar();
    } catch (err) {
      setError(mensajePanel(err));
      setOcupado(false);
    }
  }

  return (
    <Hoja titulo="Registrar pago" onCerrar={onCerrar}>
      <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
        <CampoSelect etiqueta="Plan" value={plan} onChange={(e) => setPlan(e.target.value)}>
          {planes.map((p) => (
            <option key={p.codigo} value={p.codigo}>
              {p.nombre}
            </option>
          ))}
        </CampoSelect>
        <CampoSelect
          etiqueta="Ciclo"
          value={ciclo}
          onChange={(e) => setCiclo(e.target.value as Ciclo)}
        >
          <option value="mensual">Mensual</option>
          <option value="anual">Anual</option>
        </CampoSelect>
        <CampoTexto
          etiqueta="Rutas adicionales"
          inputMode="numeric"
          value={adicionales}
          onChange={(e) => setAdicionales(e.target.value.replace(/\D/g, ''))}
        />
        {precio ? (
          <p role="status" data-testid="precio-calculado">
            Calculado: <strong className="cifra">{pesosTxt(precio.total)}</strong>
            {precio.credito > 0 ? ` (crédito ${pesosTxt(precio.credito)})` : ''} · del{' '}
            {dia(precio.desde)} al {dia(precio.hasta)}
          </p>
        ) : null}
        <CampoTexto
          etiqueta="Monto recibido en pesos"
          inputMode="numeric"
          value={monto ?? String(precio?.total ?? '')}
          ayuda={pesosTxt(valor)}
          onChange={(e) => setMonto(e.target.value.replace(/\D/g, ''))}
        />
        <CampoTexto etiqueta="Medio" value={medio} onChange={(e) => setMedio(e.target.value)} />
        <CampoTexto
          etiqueta="Referencia"
          value={referencia}
          onChange={(e) => setReferencia(e.target.value)}
        />
        {difiere ? (
          <CampoTexto
            etiqueta="Motivo de la diferencia"
            value={motivo}
            error={faltaMotivo}
            onChange={(e) => setMotivo(e.target.value)}
          />
        ) : null}
        <AvisoError texto={error} />
        <div className="hoja__acciones">
          <Boton type="submit" cargando={ocupado} disabled={!enLinea || !precio}>
            Registrar como confirmado
          </Boton>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
        </div>
      </form>
    </Hoja>
  );
}

function HojaAjuste({ empresa, planes, onCerrar, recargar }: PropsHoja) {
  const { api, enLinea } = usePanel();
  const s = empresa.suscripcion;
  const [plan, setPlan] = useState(s.plan.codigo);
  const [adicionales, setAdicionales] = useState(String(s.rutas_adicionales));
  const [hasta, setHasta] = useState(s.vigente_hasta);
  const [conPactado, setConPactado] = useState(empresa.precio_pactado !== null);
  const [pactado, setPactado] = useState(String(empresa.precio_pactado ?? ''));
  const [pactadoHasta, setPactadoHasta] = useState(empresa.precio_pactado_hasta ?? '');
  const [motivo, setMotivo] = useState('');
  const [faltaMotivo, setFaltaMotivo] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (!motivo.trim()) {
      setFaltaMotivo('Escribe el motivo.');
      return;
    }
    // Solo se manda lo que cambió del precio pactado.
    const antes = empresa.precio_pactado !== null;
    const cambioPactado =
      conPactado !== antes ||
      (conPactado &&
        (aEntero(pactado) !== empresa.precio_pactado ||
          pactadoHasta !== empresa.precio_pactado_hasta));
    setOcupado(true);
    setError(null);
    try {
      await api.rpc('plataforma_ajustar_suscripcion', {
        p: {
          org_id: s.org_id,
          plan,
          rutas_adicionales: aEntero(adicionales),
          vigente_hasta: hasta,
          ...(cambioPactado
            ? {
                precio_pactado: conPactado && pactado ? aEntero(pactado) : null,
                precio_pactado_hasta: conPactado && pactadoHasta ? pactadoHasta : null,
              }
            : {}),
          motivo: motivo.trim(),
        },
      });
      await recargar();
      onCerrar();
    } catch (err) {
      setError(mensajePanel(err));
      setOcupado(false);
    }
  }

  return (
    <Hoja titulo="Ajustar suscripción" onCerrar={onCerrar}>
      <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
        <CampoSelect etiqueta="Plan" value={plan} onChange={(e) => setPlan(e.target.value)}>
          {planes.map((p) => (
            <option key={p.codigo} value={p.codigo}>
              {p.nombre}
            </option>
          ))}
        </CampoSelect>
        <CampoTexto
          etiqueta="Rutas adicionales"
          inputMode="numeric"
          value={adicionales}
          onChange={(e) => setAdicionales(e.target.value.replace(/\D/g, ''))}
        />
        <CampoTexto
          etiqueta="Vigente hasta"
          type="date"
          value={hasta}
          onChange={(e) => setHasta(e.target.value || s.vigente_hasta)}
        />
        <Casilla checked={conPactado} onChange={(e) => setConPactado(e.target.checked)}>
          Precio pactado (cliente fundador)
        </Casilla>
        {conPactado ? (
          <>
            <CampoTexto
              etiqueta="Precio mensual pactado en pesos"
              inputMode="numeric"
              value={pactado}
              onChange={(e) => setPactado(e.target.value.replace(/\D/g, ''))}
            />
            <CampoTexto
              etiqueta="Precio pactado hasta"
              type="date"
              value={pactadoHasta}
              onChange={(e) => setPactadoHasta(e.target.value)}
            />
          </>
        ) : null}
        <CampoTexto
          etiqueta="Motivo"
          value={motivo}
          error={faltaMotivo}
          onChange={(e) => setMotivo(e.target.value)}
        />
        <AvisoError texto={error} />
        <div className="hoja__acciones">
          <Boton type="submit" cargando={ocupado} disabled={!enLinea}>
            Guardar ajuste
          </Boton>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
        </div>
      </form>
    </Hoja>
  );
}

function ServiciosEmpresa({
  orgId,
  servicios,
  recargar,
}: {
  orgId: string;
  servicios: Servicio[];
  recargar(): Promise<void>;
}) {
  const { api, enLinea } = usePanel();
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState<Servicio | null>(null);
  return (
    <Tarjeta className="ficha__bloque" aria-labelledby="det-servicios">
      <h2 id="det-servicios" className="mas__subtitulo">
        Servicios adicionales
      </h2>
      {servicios.map((v) => (
        <div key={v.codigo} className="panel__fila">
          <CampoSelect
            etiqueta={v.nombre}
            ayuda={v.disponible ? 'Disponible' : 'Todavía no disponible'}
            disabled={!enLinea}
            value={v.estado ?? ''}
            onChange={(e) => {
              setError(null);
              void api
                .rpc('plataforma_servicio', {
                  p_org_id: orgId,
                  p_codigo: v.codigo,
                  p_estado: e.target.value,
                })
                .then(recargar)
                .catch((err: unknown) => setError(mensajePanel(err)));
            }}
          >
            {v.estado === null ? <option value="">Sin pedir</option> : null}
            <option value="solicitado">Solicitado</option>
            <option value="activo">Activo</option>
            <option value="inactivo">Inactivo</option>
          </CampoSelect>
          <Boton variante="secundario" disabled={!enLinea} onClick={() => setEditando(v)}>
            Editar catálogo
          </Boton>
        </div>
      ))}
      <AvisoError texto={error} />
      {editando ? (
        <HojaServicio servicio={editando} onCerrar={() => setEditando(null)} recargar={recargar} />
      ) : null}
    </Tarjeta>
  );
}

function HojaServicio({
  servicio,
  onCerrar,
  recargar,
}: {
  servicio: Servicio;
  onCerrar(): void;
  recargar(): Promise<void>;
}) {
  const { api } = usePanel();
  const [nombre, setNombre] = useState(servicio.nombre);
  const [disponible, setDisponible] = useState(servicio.disponible);
  const [precio, setPrecio] = useState(String(servicio.precio_mensual ?? ''));
  return (
    <HojaAccion
      titulo="Editar servicio"
      accion="Guardar servicio"
      onCerrar={onCerrar}
      onConfirmar={async () => {
        await api.rpc('plataforma_guardar_servicio', {
          p: {
            codigo: servicio.codigo,
            nombre: nombre.trim(),
            disponible,
            precio_mensual: precio ? aEntero(precio) : null,
          },
        });
        await recargar();
      }}
    >
      <p className="pagina__apoyo">Cambia el catálogo para todas las empresas.</p>
      <CampoTexto etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} />
      <CampoTexto
        etiqueta="Precio mensual en pesos (opcional)"
        inputMode="numeric"
        value={precio}
        onChange={(e) => setPrecio(e.target.value.replace(/\D/g, ''))}
      />
      <Casilla checked={disponible} onChange={(e) => setDisponible(e.target.checked)}>
        Disponible para pedir
      </Casilla>
    </HojaAccion>
  );
}
