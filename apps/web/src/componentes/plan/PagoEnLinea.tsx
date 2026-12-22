import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useApp } from '../../app/contexto';
import { ErrorApi } from '../../datos/api';
import { mensajeServidor } from '../../datos/errores';
import { pesosTxt } from '../../datos/formato';
import { MINIMO_EN_LINEA } from '../../datos/pagosEnLinea';
import type { PagoCreado, ResultadoSimulado } from '../../datos/pagosEnLinea';
import { recordarIntento } from '../../datos/regresoPago';
import type { Ciclo } from '../../datos/suscripcion';
import { Boton, Hoja } from '../../ui';
import { AvisoError } from '../SinSenal';
import { irAWompi } from './irAWompi';

const NO_SE_PUDO = 'No pudimos abrir el pago en línea. Inténtalo de nuevo o paga a mano.';

const SIMULACION: Array<[ResultadoSimulado, string]> = [
  ['aprobado', 'Aprobar pago'],
  ['rechazado', 'Rechazar pago'],
  ['pendiente', 'Dejar pendiente'],
  ['por_revisar', 'Dejar por revisar'],
];

/**
 * "Pagar con Wompi". Solo aparece si la función `kuadra-pagos` dice que está disponible; sin
 * señal o sin llaves no muestra nada y el pago a mano sigue igual.
 */
export function PagoEnLinea({
  orgId,
  plan,
  ciclo,
  adicionales,
  total,
  permitido,
  reportePendiente,
  enLinea,
}: {
  orgId: string;
  plan: string;
  ciclo: Ciclo;
  adicionales: number;
  /** El total que se ve; null mientras se calcula. */
  total: number | null;
  /** El plan elegido se puede pagar (cabe y no hay que pedirlo por escrito). */
  permitido: boolean;
  reportePendiente: boolean;
  enLinea: boolean;
}) {
  const { api, db, contexto } = useApp();
  const navegar = useNavigate();
  const [estado, setEstado] = useState<{ disponible: boolean; pruebas: boolean } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [simulando, setSimulando] = useState<PagoCreado | null>(null);
  const enCurso = useRef(false);

  useEffect(() => {
    if (!enLinea) return;
    let vivo = true;
    api.pagos
      .disponible()
      .then((d) => vivo && setEstado(d))
      .catch(() => vivo && setEstado(null));
    return () => {
      vivo = false;
    };
  }, [api, enLinea]);

  const liberar = () => {
    enCurso.current = false;
    setOcupado(false);
  };

  // Al volver con "atrás" el navegador restaura la página con el botón todavía ocupado.
  useEffect(() => {
    const volver = (e: PageTransitionEvent) => {
      if (e.persisted) liberar();
    };
    window.addEventListener('pageshow', volver);
    return () => window.removeEventListener('pageshow', volver);
  }, []);

  if (!enLinea || !estado?.disponible) return null;
  if (reportePendiente) {
    return (
      <p className="pagina__apoyo">
        Como tienes un pago reportado por confirmar, por ahora no puedes pagar en línea: así no
        pagas dos veces.
      </p>
    );
  }
  if (!permitido || total === null || total < MINIMO_EN_LINEA) return null;

  async function pagar() {
    if (enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    setError(null);
    try {
      const pago = await api.pagos.crear({
        org_id: orgId,
        plan,
        ciclo,
        rutas_adicionales: adicionales,
      });
      await recordarIntento(db, {
        referencia: pago.referencia,
        org_id: orgId,
        org_nombre: contexto?.org_nombre ?? '',
      });
      if (api.pagos.simular) {
        setSimulando(pago);
        liberar();
      } else if (!irAWompi(pago.url)) {
        setError(NO_SE_PUDO);
        liberar();
      }
      // Si ya se está yendo a Wompi, el botón se queda ocupado.
    } catch (err) {
      // Los rechazos de negocio (4xx) ya vienen en lenguaje claro.
      const claro =
        err instanceof ErrorApi &&
        err.estado >= 400 &&
        err.estado < 500 &&
        ![401, 403, 404].includes(err.estado);
      setError(claro ? err.message : mensajeServidor(err, NO_SE_PUDO));
      liberar();
    }
  }

  async function simular(resultado: ResultadoSimulado) {
    const { referencia } = simulando!;
    const id = await api.pagos.simular!(referencia, resultado);
    setSimulando(null);
    navegar(`/plan?pago=${referencia}&id=${id}`);
  }

  return (
    <div className="pago-linea">
      {estado.pruebas ? (
        <p className="banner" role="note">
          <span>Modo de prueba: no se cobra</span>
        </p>
      ) : null}
      <p>
        Total: <strong className="cifra">{pesosTxt(total)}</strong>
      </p>
      <Boton cargando={ocupado} onClick={() => void pagar()}>
        Pagar con tarjeta, PSE o Nequi por Wompi
      </Boton>
      <p className="pagina__apoyo">
        El pago se hace en la página de Wompi: Kuadra no ve los datos de tu tarjeta y el plan no se
        renueva solo.
      </p>
      <AvisoError texto={error} />
      {simulando ? (
        <Hoja titulo="Pago de demostración" onCerrar={() => setSimulando(null)}>
          <p>
            Aquí no se abre Wompi ni se cobra nada. Elige cómo termina el pago de{' '}
            <strong className="cifra">{pesosTxt(simulando.monto)}</strong>.
          </p>
          <div className="hoja__acciones">
            {SIMULACION.map(([resultado, texto]) => (
              <Boton
                key={resultado}
                variante={resultado === 'aprobado' ? 'primario' : 'secundario'}
                onClick={() => void simular(resultado)}
              >
                {texto}
              </Boton>
            ))}
          </div>
        </Hoja>
      ) : null}
    </div>
  );
}
