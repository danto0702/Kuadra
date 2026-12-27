import { useCallback, useEffect, useState } from 'react';
import { Boton, Icono } from '../ui';
import { pesosTxt } from '../datos/formato';
import { ahorroAnual, pedirPlanes } from './api';
import type { Plan } from './api';
import { CONTACTO, enlaceWhatsApp } from './config';
import type { Contacto } from './config';
import { FormSolicitud } from './FormSolicitud';
import { Marco } from './Marco';

type Ciclo = 'mensual' | 'anual';
type Estado =
  { tipo: 'cargando' } | { tipo: 'error' } | { tipo: 'listo'; planes: Plan[]; contacto: Contacto };

const PARADAS = [
  {
    icono: 'route',
    titulo: 'La ruta del día',
    texto:
      'Cada cobrador ve a quién le toca hoy, con cuota, saldo y días de atraso. Puede ordenar las paradas en el mapa.',
  },
  {
    icono: 'money',
    titulo: 'El cobro en la puerta',
    texto:
      'En efectivo, digital o mixto. El efectivo de la cuota del día se registra en tres toques y el comprobante sale por WhatsApp o PDF.',
  },
  {
    icono: 'wifi-off',
    titulo: 'Sin señal también',
    texto:
      'Lo que se registra queda guardado en el teléfono y se envía solo cuando vuelve la conexión.',
  },
  {
    icono: 'scale',
    titulo: 'La caja cuadra',
    texto:
      'Base, gastos, entregas y cierre del día, con arqueo ciego si lo activas. La diferencia queda a la vista.',
  },
  {
    icono: 'file-check',
    titulo: 'La oficina verifica',
    texto:
      'Los pagos digitales pasan por una bandeja para aprobarlos o rechazarlos, con alertas como la referencia repetida.',
  },
  {
    icono: 'chart',
    titulo: 'Y se ve cómo va',
    texto: 'Recaudo, efectividad y cartera en riesgo por ruta, con exportación a Excel, CSV y PDF.',
  },
] as const;

const PREGUNTAS = [
  [
    '¿Necesito tarjeta para la prueba?',
    'No. La prueba dura 14 días, incluye todas las funciones (hasta 20 rutas) y no se convierte sola en un pago.',
  ],
  [
    '¿Qué pasa cuando vence?',
    'Tienes 5 días más con todo funcionando y un aviso. Después la cuenta queda en solo lectura: puedes consultar y exportar, pero no registrar. Lo que se haya cobrado sin señal se conserva en el teléfono y se envía al reactivar.',
  ],
  ['¿Cuentan las rutas que desactivo?', 'No. Una ruta desactivada no ocupa cupo en tu plan.'],
  [
    '¿Cómo se paga?',
    'Pagas por transferencia y reportas el pago desde la app; lo confirmamos a mano. Si la app muestra la opción de pago en línea, también puedes pagar por ahí: lo procesa Wompi en su propia página. No hay cobros automáticos ni renovación automática.',
  ],
  [
    '¿Kuadra presta dinero o cobra por mí?',
    'No. Es un programa para que tu empresa lleve sus propios créditos y cobros. Las condiciones, las tasas y la forma de cobrar son responsabilidad de tu empresa.',
  ],
  [
    '¿Envía recordatorios automáticos por WhatsApp?',
    'Todavía no. Hoy el comprobante se comparte con un enlace de WhatsApp que envías tú.',
  ],
  [
    '¿En qué dispositivos funciona?',
    'En el navegador de Android, iPhone o computador, y se puede instalar en la pantalla de inicio.',
  ],
] as const;

function TarjetaPlan({ plan, ciclo }: { plan: Plan; ciclo: Ciclo }) {
  const anual = ciclo === 'anual';
  const ahorro = ahorroAnual(plan);
  const extra = plan.precio_ruta_adicional;
  return (
    <li className={plan.recomendado ? 'plan plan--recomendado' : 'plan'}>
      {plan.recomendado ? <p className="plan__sello">Recomendado</p> : null}
      <h3>{plan.nombre}</h3>
      <p className="plan__rutas">
        {plan.rutas_incluidas} {plan.rutas_incluidas === 1 ? 'ruta activa' : 'rutas activas'}
      </p>
      <p className="plan__precio">
        <span className="cifra">{pesosTxt(anual ? plan.precio_anual : plan.precio_mensual)}</span>
        <span>{anual ? 'al año' : 'al mes'}</span>
      </p>
      <p className="plan__nota">más IVA, si aplica</p>
      <p className="plan__ahorro">
        {ahorro > 0 ? (
          <>
            {anual ? 'Ahorras ' : 'Con pago anual ahorras '}
            <span className="junto">{pesosTxt(ahorro)}</span>
            {anual ? ' frente a pagar 12 meses.' : '.'}
          </>
        ) : null}
      </p>
      <ul className="plan__lista">
        <li>
          <Icono id="check" tamano={20} />
          {extra === null
            ? 'No admite rutas adicionales'
            : `Ruta adicional: ${pesosTxt(anual ? extra * 10 : extra)} ${anual ? 'al año' : 'al mes'}`}
        </li>
        <li>
          <Icono id="check" tamano={20} />
          Todas las funciones; clientes, créditos y usuarios sin límite
        </li>
        {plan.soporte_prioritario ? (
          <li>
            <Icono id="check" tamano={20} />
            Soporte prioritario
          </li>
        ) : null}
        {plan.ayuda_inicial ? (
          <li>
            <Icono id="check" tamano={20} />
            Ayuda con la carga inicial
          </li>
        ) : null}
      </ul>
      <a
        className={`boton ${plan.recomendado ? 'boton--primario' : 'boton--secundario'}`}
        href="#solicitar"
        data-plan={plan.codigo}
        aria-label={`Pedir la prueba del plan ${plan.nombre}`}
      >
        Pedir la prueba
      </a>
    </li>
  );
}

function SinPlanes({ reintentar }: { reintentar: () => void }) {
  return (
    <div className="pub-aviso" role="alert">
      <p>
        <strong>No pudimos cargar los precios.</strong> Escríbenos y te los enviamos, o vuelve a
        intentarlo.
      </p>
      <p>
        <a href={enlaceWhatsApp(CONTACTO.whatsapp, 'Hola, quiero conocer los planes de Kuadra.')}>
          WhatsApp +57 312 388 5012
        </a>
        {' · '}
        <a href={`mailto:${CONTACTO.correo}`}>{CONTACTO.correo}</a>
      </p>
      <Boton variante="secundario" icono="sync" onClick={reintentar}>
        Reintentar
      </Boton>
    </div>
  );
}

export function PaginaPlanes() {
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' });
  const [ciclo, setCiclo] = useState<Ciclo>('mensual');
  const [planElegido, setPlanElegido] = useState('');

  const cargar = useCallback(() => {
    setEstado({ tipo: 'cargando' });
    pedirPlanes().then(
      (r) => setEstado({ tipo: 'listo', ...r }),
      () => setEstado({ tipo: 'error' }),
    );
  }, []);
  useEffect(cargar, [cargar]);

  // Al tocar "Pedir la prueba" en un plan, el formulario lo trae elegido.
  useEffect(() => {
    const elegir = (e: MouseEvent) => {
      const codigo = (e.target as Element).closest?.('[data-plan]')?.getAttribute('data-plan');
      if (codigo) setPlanElegido(codigo);
    };
    document.addEventListener('click', elegir);
    return () => document.removeEventListener('click', elegir);
  }, []);

  return (
    <Marco
      titulo="Planes y prueba gratis · Kuadra de PascalIA"
      descripcion="Kuadra: programa para créditos y cobranza en ruta, con o sin señal. Conoce los planes y pide la prueba de 14 días sin tarjeta."
      acciones={
        <a className="pub-enlace pub-enlace--planes" href="#planes">
          Planes
        </a>
      }
    >
      <section className="hero" aria-labelledby="titulo">
        <div className="pub-ancho hero__rejilla">
          <div className="hero__texto">
            <p className="hero__antetitulo">Créditos y cobranza en ruta</p>
            <h1 id="titulo">
              La ruta, el cobro y la caja <em>en una sola cuenta</em>
            </h1>
            <p className="hero__resumen">
              Kuadra lleva los créditos de tu empresa: quién paga hoy, cuánto se recibió y cómo
              quedó la caja. Funciona en el teléfono del cobrador aunque no haya señal.
            </p>
            <div className="hero__acciones">
              <a className="boton boton--primario" href="#solicitar">
                Pedir prueba de 14 días
              </a>
              <a className="boton hero__demo" href="/?demo=1">
                Ver demostración
              </a>
            </div>
            <p className="hero__nota">Sin tarjeta y sin cobro de inscripción.</p>
          </div>
          <figure className="telefono">
            <img
              src="/capturas/ruta.webp"
              width={390}
              height={760}
              alt="Pantalla de la ruta del día en Kuadra: visitas y tiempo que faltan, a quién visitar ahora, registro por voz y lo cobrado hoy"
            />
            <figcaption>Captura de la demostración. Datos ficticios.</figcaption>
          </figure>
        </div>
      </section>

      <section className="pub-seccion" aria-labelledby="que-es">
        <div className="pub-ancho">
          <h2 id="que-es">Un día de trabajo, parada por parada</h2>
          <ol className="recorrido">
            {PARADAS.map((p, i) => (
              <li key={p.titulo}>
                <span className="recorrido__numero" aria-hidden="true">
                  {i + 1}
                </span>
                <h3>
                  <Icono id={p.icono} />
                  {p.titulo}
                </h3>
                <p>{p.texto}</p>
              </li>
            ))}
          </ol>
          <figure className="pantalla">
            <img
              src="/capturas/reportes.webp"
              width={1366}
              height={780}
              loading="lazy"
              alt="Reportes de Kuadra en computador: recaudado, efectividad, resultado estimado y recaudo diario"
            />
            <figcaption>
              Reportes en computador. Captura de la demostración, datos ficticios.
            </figcaption>
          </figure>
          <p className="pub-apoyo">
            Además: condiciones de crédito configurables (frecuencia de pago, modalidad, festivos de
            Colombia, mora y gracia), renovaciones, novedades y promesas de pago, permisos por rol y
            acceso con PIN.
          </p>
        </div>
      </section>

      <section className="pub-seccion pub-seccion--planes" id="planes" aria-labelledby="t-planes">
        <div className="pub-ancho">
          <h2 id="t-planes">Planes por rutas activas</h2>
          <p className="pub-apoyo">
            Todas las funciones en todos los planes. Cambia cuántas rutas puedes tener activas y la
            atención. Sin renovación automática.
          </p>
          {estado.tipo === 'cargando' ? (
            <p className="pub-apoyo" role="status">
              Cargando los planes…
            </p>
          ) : estado.tipo === 'error' ? (
            <SinPlanes reintentar={cargar} />
          ) : (
            <>
              <fieldset className="ciclo">
                <legend className="solo-lectores">Forma de pago</legend>
                {(['mensual', 'anual'] as const).map((c) => (
                  <label key={c}>
                    <input
                      type="radio"
                      name="ciclo"
                      value={c}
                      checked={ciclo === c}
                      onChange={() => setCiclo(c)}
                    />
                    <span>{c === 'mensual' ? 'Pago mensual' : 'Pago anual'}</span>
                  </label>
                ))}
              </fieldset>
              <ul className="planes">
                {estado.planes.map((p) => (
                  <TarjetaPlan key={p.codigo} plan={p} ciclo={ciclo} />
                ))}
              </ul>
              <p className="pub-apoyo">
                Precios en pesos colombianos, más IVA, si aplica.{' '}
                <a
                  href={enlaceWhatsApp(
                    estado.contacto.whatsapp,
                    'Hola, tengo una pregunta sobre los planes de Kuadra.',
                  )}
                >
                  Pregúntanos por WhatsApp
                </a>{' '}
                o a <a href={`mailto:${estado.contacto.correo}`}>{estado.contacto.correo}</a>.
              </p>
            </>
          )}
        </div>
      </section>

      <section className="pub-seccion" aria-labelledby="t-preguntas">
        <div className="pub-ancho pub-angosto">
          <h2 id="t-preguntas">Preguntas frecuentes</h2>
          <div className="preguntas">
            {PREGUNTAS.map(([pregunta, respuesta]) => (
              <details key={pregunta}>
                <summary>{pregunta}</summary>
                <p>{respuesta}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="pub-seccion" id="solicitar" aria-labelledby="t-solicitar">
        <div className="pub-ancho pub-angosto">
          <FormSolicitud
            planes={estado.tipo === 'listo' ? estado.planes : []}
            plan={planElegido}
            onPlan={setPlanElegido}
          />
        </div>
      </section>
    </Marco>
  );
}
