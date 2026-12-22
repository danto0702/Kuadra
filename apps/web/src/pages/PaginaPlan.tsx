import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { uuidv7 } from '@kuadra/dominio';
import { useApp } from '../app/contexto';
import { useEnLinea } from '../app/useEnLinea';
import { DesglosePrecio, TarjetasPlanes } from '../componentes/plan/Precios';
import { PagoEnLinea } from '../componentes/plan/PagoEnLinea';
import { RegresoPago } from '../componentes/plan/RegresoPago';
import type { Vista } from '../componentes/plan/RegresoPago';
import { AvisoError, SinSenal } from '../componentes/SinSenal';
import { mensajeServidor } from '../datos/errores';
import { aEntero, fechaCorta, pesosTxt } from '../datos/formato';
import type { MiSuscripcion, PagoPlan, Precio } from '../datos/plataforma';
import { ETIQUETA_ESTADO, ETIQUETA_PAGO } from '../datos/textos';
import { guardarSuscripcion } from '../datos/suscripcion';
import type { Ciclo } from '../datos/suscripcion';
import { Boton, CampoSelect, CampoTexto, Icono, Tarjeta } from '../ui';

const MEDIOS = ['Nequi', 'Bre-B', 'Transferencia bancaria', 'Otro'];

/** "Mi plan" (solo administrador): estado, precios, cómo pagar y reportar el pago. */
export function PaginaPlan() {
  const { api, db, contexto, sync } = useApp();
  const enLinea = useEnLinea();
  const orgId = contexto?.org_id;
  const esAdmin = contexto?.rol === 'admin';
  const [datos, setDatos] = useState<MiSuscripcion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vistaPago, setVistaPago] = useState<Vista | null>(null);

  const cargar = useCallback(async () => {
    if (!orgId || !esAdmin) return;
    try {
      const d = (await api.rpc('mi_suscripcion', { p_org_id: orgId })) as MiSuscripcion;
      setDatos(d);
      setError(null);
      await guardarSuscripcion(db, orgId, d.suscripcion);
      // Si el plan se reactivó, lo que estaba esperando sale ya.
      if (!d.suscripcion.solo_lectura) void sync.sincronizar({ forzar: true });
    } catch (err) {
      setError(mensajeServidor(err, 'No pudimos cargar tu plan.'));
    }
  }, [api, db, sync, orgId, esAdmin]);

  useEffect(() => {
    if (enLinea) void cargar();
  }, [cargar, enLinea]);

  const regreso = (
    <RegresoPago
      ajustes={datos?.ajustes}
      enLinea={enLinea}
      onAprobado={() => void cargar()}
      onVista={setVistaPago}
    />
  );

  if (!esAdmin) {
    return (
      <>
        <h1 className="pagina__titulo">Mi plan</h1>
        {regreso}
        <p className="banner" role="alert">
          <Icono id="lock" />
          <span>El plan lo maneja el administrador de tu empresa. Avísale si necesitas algo.</span>
        </p>
      </>
    );
  }

  return (
    <>
      <h1 className="pagina__titulo">Mi plan</h1>
      {regreso}
      {!enLinea ? <SinSenal para="ver y pagar tu plan" /> : null}
      <AvisoError texto={error} />
      {error ? (
        <Boton
          variante="secundario"
          icono="sync"
          className="config__accion"
          onClick={() => void cargar()}
        >
          Reintentar
        </Boton>
      ) : null}
      {datos ? (
        <Contenido
          datos={datos}
          recargar={cargar}
          enLinea={enLinea}
          pagoEnRevision={vistaPago === 'por_revisar'}
        />
      ) : enLinea && !error ? (
        <p className="pagina__apoyo">Cargando…</p>
      ) : null}
    </>
  );
}

function Contenido({
  datos,
  recargar,
  enLinea,
  pagoEnRevision,
}: {
  datos: MiSuscripcion;
  recargar(): Promise<void>;
  enLinea: boolean;
  pagoEnRevision: boolean;
}) {
  const s = datos.suscripcion;
  const actual = datos.planes.find((p) => p.codigo === s.plan.codigo);
  const [planCodigo, setPlanCodigo] = useState(
    () => actual?.codigo ?? datos.planes[0]?.codigo ?? '',
  );
  const [ciclo, setCiclo] = useState<Ciclo>(s.ciclo ?? 'mensual');
  const [adicionales, setAdicionales] = useState(s.rutas_adicionales);
  const [precio, setPrecio] = useState<Precio | null>(null);
  const [errorPrecio, setErrorPrecio] = useState<string | null>(null);
  const { api } = useApp();

  const plan = datos.planes.find((p) => p.codigo === planCodigo);
  const admite = plan !== undefined && plan.precio_ruta_adicional !== null;
  const extra = admite ? adicionales : 0;
  const pendiente = datos.pagos.find((p) => p.estado === 'reportado');

  useEffect(() => {
    if (!enLinea || !planCodigo) return;
    let vivo = true;
    setErrorPrecio(null);
    api
      .rpc('calcular_precio', {
        p_org_id: s.org_id,
        p_plan: planCodigo,
        p_ciclo: ciclo,
        p_rutas_adicionales: extra,
      })
      .then((p) => vivo && setPrecio(p as Precio))
      .catch((err: unknown) => {
        if (!vivo) return;
        setPrecio(null);
        setErrorPrecio(mensajeServidor(err, 'No pudimos calcular el precio.'));
      });
    return () => {
      vivo = false;
    };
  }, [api, s.org_id, planCodigo, ciclo, extra, enLinea, datos]);

  // El crédito por lo no usado cubre todo: ese cambio lo hace la plataforma.
  const porEscrito =
    !!precio && precio.credito > 0 && precio.credito >= precio.base + precio.adicionales;
  const cabe = !plan || s.rutas_activas <= plan.rutas_incluidas + extra;

  return (
    <>
      <Tarjeta className="ficha__bloque" aria-labelledby="plan-estado">
        <h2 id="plan-estado" className="mas__subtitulo">
          {s.tipo === 'prueba' ? 'Prueba gratis' : `Plan ${s.plan.nombre}`}
        </h2>
        <dl className="plan__totales">
          <div>
            <dt>Estado</dt>
            <dd data-testid="plan-estado">{ETIQUETA_ESTADO[s.estado]}</dd>
          </div>
          <div>
            <dt>{s.solo_lectura || s.estado === 'gracia' ? 'Venció el' : 'Vigente hasta'}</dt>
            <dd>{fechaCorta(s.vigente_hasta)}</dd>
          </div>
          <div>
            <dt>Rutas activas</dt>
            <dd data-testid="plan-rutas">
              {s.rutas_activas} de {s.rutas_limite}
            </dd>
          </div>
        </dl>
        {datos.precio_pactado !== null && datos.precio_pactado_hasta ? (
          <p className="pagina__apoyo">
            Tienes un precio pactado de {pesosTxt(datos.precio_pactado)} al mes hasta el{' '}
            {fechaCorta(datos.precio_pactado_hasta)}.
          </p>
        ) : null}
        <p className="pagina__apoyo">
          No se renueva solo ni se hacen cobros automáticos. Para cancelar no tienes que hacer nada:
          simplemente no pagues. Al vencer puedes seguir consultando y exportando.
        </p>
      </Tarjeta>

      {pendiente ? <PagoPendiente pago={pendiente} datos={datos} /> : null}

      <section aria-labelledby="plan-planes" className="plan-seccion">
        <h2 id="plan-planes" className="mas__subtitulo">
          Planes
        </h2>
        <p className="pagina__apoyo">
          Todas las funciones en todos los planes; clientes, créditos y usuarios sin límite. Precios
          más IVA, si aplica.
        </p>
        <TarjetasPlanes
          planes={datos.planes}
          elegido={planCodigo}
          actual={s.tipo === 'pagada' ? s.plan.codigo : null}
          onElegir={setPlanCodigo}
        />
      </section>

      <Tarjeta className="ficha__bloque" aria-labelledby="plan-pago">
        <h2 id="plan-pago" className="mas__subtitulo">
          Cuánto pagas
        </h2>
        <fieldset className="tema">
          <legend className="campo__etiqueta">Ciclo de pago</legend>
          <div className="tema__opciones">
            {(
              [
                ['mensual', 'Mensual'],
                ['anual', 'Anual (pagas 10 meses)'],
              ] as const
            ).map(([valor, texto]) => (
              <label key={valor} className="tema__opcion">
                <input
                  type="radio"
                  name="ciclo"
                  checked={ciclo === valor}
                  onChange={() => setCiclo(valor)}
                />
                <span>{texto}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {admite ? (
          <CampoTexto
            etiqueta="Rutas adicionales"
            ayuda={`Cada una cuesta ${pesosTxt(plan.precio_ruta_adicional! * (ciclo === 'anual' ? 10 : 1))} ${ciclo === 'anual' ? 'al año' : 'al mes'}.`}
            inputMode="numeric"
            autoComplete="off"
            value={String(adicionales)}
            onChange={(e) => setAdicionales(Math.min(500, aEntero(e.target.value)))}
          />
        ) : null}
        <AvisoError texto={errorPrecio} />
        {!cabe && plan ? (
          <p className="campo__error" role="alert">
            Tienes {s.rutas_activas} rutas activas y ese plan permite {plan.rutas_incluidas + extra}
            . Desactiva rutas o elige otro plan.
          </p>
        ) : null}
        {precio && plan ? (
          <DesglosePrecio precio={precio} plan={plan} ciclo={ciclo} adicionales={extra} />
        ) : null}
        {porEscrito ? (
          <p className="banner" role="status">
            <span>Escríbenos para hacer este cambio.</span>
          </p>
        ) : null}
      </Tarjeta>

      <Tarjeta className="ficha__bloque" aria-labelledby="plan-como">
        <h2 id="plan-como" className="mas__subtitulo">
          Cómo pagar
        </h2>
        <p className="plan__instrucciones">
          {datos.ajustes.instrucciones_pago ||
            'Escríbenos y te indicamos dónde hacer el pago de tu plan.'}
        </p>
        <Contacto datos={datos} />
        {pagoEnRevision ? null : (
          <PagoEnLinea
            orgId={s.org_id}
            plan={planCodigo}
            ciclo={ciclo}
            adicionales={extra}
            total={precio?.total ?? null}
            permitido={!porEscrito && cabe}
            reportePendiente={!!pendiente}
            enLinea={enLinea}
          />
        )}
        {pendiente ? (
          <p className="pagina__apoyo">
            Ya reportaste un pago. Cuando lo confirmemos podrás reportar otro.
          </p>
        ) : (
          <FormReporte
            orgId={s.org_id}
            plan={planCodigo}
            ciclo={ciclo}
            adicionales={extra}
            bloqueado={!enLinea || !precio || porEscrito || !cabe}
            onReportado={recargar}
          />
        )}
      </Tarjeta>

      <Tarjeta className="ficha__bloque" aria-labelledby="plan-historial">
        <h2 id="plan-historial" className="mas__subtitulo">
          Historial de pagos
        </h2>
        {datos.pagos.length === 0 ? (
          <p className="pagina__apoyo">Todavía no hay pagos.</p>
        ) : (
          <ul className="ficha__lista">
            {datos.pagos.map((p) => (
              <li key={p.id} className="ficha__fila">
                <span>
                  {nombrePlan(datos, p.plan_codigo)} {p.ciclo} · {fechaCorta(fechaDe(p))}
                  {p.periodo_desde && p.periodo_hasta && p.estado === 'confirmado'
                    ? ` · del ${fechaCorta(p.periodo_desde)} al ${fechaCorta(p.periodo_hasta)}`
                    : ''}
                  {p.motivo && p.estado !== 'confirmado' ? ` · ${p.motivo}` : ''}
                </span>
                <span className="cifra">{pesosTxt(p.monto)}</span>
                <span className="ficha__estado">{ETIQUETA_PAGO[p.estado]}</span>
              </li>
            ))}
          </ul>
        )}
      </Tarjeta>

      <Servicios datos={datos} recargar={recargar} enLinea={enLinea} />
    </>
  );
}

const fechaDe = (p: PagoPlan) => p.reportado_en.slice(0, 10);
const nombrePlan = (d: MiSuscripcion, codigo: string) =>
  d.planes.find((p) => p.codigo === codigo)?.nombre ?? codigo;

function PagoPendiente({ pago, datos }: { pago: PagoPlan; datos: MiSuscripcion }) {
  return (
    <div className="banner" role="status" data-testid="pago-pendiente">
      <Icono id="alert" />
      <span>
        Pago por confirmar: <strong className="cifra">{pesosTxt(pago.monto)}</strong> por el plan{' '}
        {nombrePlan(datos, pago.plan_codigo)} {pago.ciclo}, {pago.medio}, referencia{' '}
        {pago.referencia}. Tu plan cambia cuando lo confirmemos.
      </span>
    </div>
  );
}

function Contacto({ datos }: { datos: MiSuscripcion }) {
  const { contacto_whatsapp: wa, contacto_correo: correo } = datos.ajustes;
  const numero = wa.replace(/\D/g, '');
  if (!numero && !correo) return null;
  return (
    <div className="ficha__acciones">
      {numero ? (
        <a
          className="boton boton--secundario"
          href={`https://wa.me/${numero.length === 10 ? `57${numero}` : numero}`}
          target="_blank"
          rel="noopener"
        >
          <Icono id="whatsapp" />
          <span>Escríbenos por WhatsApp</span>
        </a>
      ) : null}
      {correo ? (
        <a className="boton boton--secundario" href={`mailto:${correo}`}>
          <span>{correo}</span>
        </a>
      ) : null}
    </div>
  );
}

function FormReporte({
  orgId,
  plan,
  ciclo,
  adicionales,
  bloqueado,
  onReportado,
}: {
  orgId: string;
  plan: string;
  ciclo: Ciclo;
  adicionales: number;
  bloqueado: boolean;
  onReportado(): Promise<void>;
}) {
  const { api } = useApp();
  // El mismo id al reintentar: el servidor no crea dos pagos.
  const id = useRef(uuidv7());
  const [medio, setMedio] = useState(MEDIOS[0]!);
  const [referencia, setReferencia] = useState('');
  const [errorRef, setErrorRef] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function reportar(e: FormEvent) {
    e.preventDefault();
    const ref = referencia.trim();
    setErrorRef(ref ? undefined : 'Escribe la referencia o el número de la transacción.');
    if (!ref) return;
    setEnviando(true);
    setError(null);
    try {
      await api.rpc('reportar_pago_suscripcion', {
        p: {
          id: id.current,
          org_id: orgId,
          plan,
          ciclo,
          rutas_adicionales: adicionales,
          medio,
          referencia: ref,
        },
      });
      id.current = uuidv7();
      setReferencia('');
      await onReportado();
    } catch (err) {
      setError(mensajeServidor(err, mensajeDe(err)));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form className="formulario" onSubmit={(e) => void reportar(e)} noValidate>
      <h3 className="plan__titulo">Reporta tu pago</h3>
      <CampoSelect
        etiqueta="Medio de pago"
        value={medio}
        onChange={(e) => setMedio(e.target.value)}
      >
        {MEDIOS.map((m) => (
          <option key={m}>{m}</option>
        ))}
      </CampoSelect>
      <CampoTexto
        etiqueta="Referencia del pago"
        autoComplete="off"
        maxLength={120}
        value={referencia}
        error={errorRef}
        onChange={(e) => setReferencia(e.target.value)}
      />
      <AvisoError texto={error} />
      <Boton type="submit" cargando={enviando} disabled={bloqueado}>
        Reportar pago
      </Boton>
    </form>
  );
}

/** Los rechazos de negocio del servidor ya vienen en lenguaje claro. */
function mensajeDe(err: unknown): string {
  const codigo = (err as { codigo?: string }).codigo;
  return codigo === '55000' || codigo === '22023'
    ? (err as Error).message
    : 'No pudimos reportar el pago. Vuelve a intentarlo.';
}

function Servicios({
  datos,
  recargar,
  enLinea,
}: {
  datos: MiSuscripcion;
  recargar(): Promise<void>;
  enLinea: boolean;
}) {
  const { api } = useApp();
  const [error, setError] = useState<string | null>(null);
  return (
    <Tarjeta className="ficha__bloque" aria-labelledby="plan-servicios">
      <h2 id="plan-servicios" className="mas__subtitulo">
        Servicios adicionales
      </h2>
      <ul className="ficha__lista">
        {datos.servicios.map((v) => (
          <li key={v.codigo} className="ficha__fila">
            <span>{v.nombre}</span>
            {v.precio_mensual !== null ? (
              <span className="cifra">{pesosTxt(v.precio_mensual)} al mes</span>
            ) : null}
            {v.estado === 'activo' ? (
              <span className="ficha__estado">Activo</span>
            ) : v.estado === 'solicitado' ? (
              <span className="ficha__estado">Solicitado</span>
            ) : !v.disponible ? (
              <span className="ficha__estado">Todavía no disponible</span>
            ) : (
              <Boton
                variante="secundario"
                disabled={!enLinea}
                onClick={() => {
                  setError(null);
                  void api
                    .rpc('solicitar_servicio', {
                      p_org_id: datos.suscripcion.org_id,
                      p_codigo: v.codigo,
                    })
                    .then(recargar)
                    .catch((err: unknown) =>
                      setError(mensajeServidor(err, 'No pudimos solicitar el servicio.')),
                    );
                }}
              >
                Solicitar
              </Boton>
            )}
          </li>
        ))}
      </ul>
      <AvisoError texto={error} />
    </Tarjeta>
  );
}
