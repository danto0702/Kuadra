import { useEffect, useState } from 'react';
import { useApp } from '../app/contexto';
import { fechaCorta, pesosTxt } from '../datos/formato';
import { ErrorApi } from '../datos/api';
import { esSinRed, mensajeReporte, pedirEstadoCuenta } from '../datos/reportes';
import type { EstadoCuenta } from '../datos/reportes';
import { Boton, Hoja } from '../ui';
import { AccionesPdf } from './AccionesPdf';
import { useModuloPdf } from './useModuloPdf';

/** Estado de cuenta y paz y salvo. Los datos vienen del servidor (incluye créditos ya pagados). */
export function HojaDocumentos({
  clienteId,
  nombre,
  onCerrar,
}: {
  clienteId: string;
  nombre: string;
  onCerrar(): void;
}) {
  const { api } = useApp();
  const { pdf, fallo } = useModuloPdf();
  const [estado, setEstado] = useState<EstadoCuenta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    let vivo = true;
    setError(null);
    pedirEstadoCuenta(api, clienteId).then(
      (e) => vivo && setEstado(e),
      (e: unknown) => {
        if (!vivo) return;
        setError(
          esSinRed(e)
            ? 'No hay señal. El estado de cuenta y el paz y salvo se generan con conexión.'
            : e instanceof ErrorApi && e.codigo === '42501'
              ? 'No tienes permiso para ver los documentos de este cliente.'
              : mensajeReporte(e),
        );
      },
    );
    return () => {
      vivo = false;
    };
  }, [api, clienteId, intento]);

  const pagados = estado?.creditos.filter((c) => c.paz_y_salvo) ?? [];
  const archivo = clienteId.replaceAll('-', '').slice(-8);

  return (
    <Hoja titulo={`Documentos de ${nombre}`} onCerrar={onCerrar}>
      {error ? (
        <>
          <p className="campo__error" role="alert">
            {error}
          </p>
          <Boton variante="secundario" onClick={() => setIntento((n) => n + 1)}>
            Reintentar
          </Boton>
        </>
      ) : !estado ? (
        <p className="pagina__apoyo" role="status">
          Consultando…
        </p>
      ) : (
        <>
          {fallo ? (
            <p className="campo__error" role="alert">
              No pudimos preparar el PDF. Cierra y vuelve a intentarlo.
            </p>
          ) : null}
          <section className="hoja__acciones" aria-labelledby="doc-estado">
            <h3 id="doc-estado" className="reportes__subsubtitulo">
              Estado de cuenta
            </h3>
            <p className="pagina__apoyo">Créditos, cuotas y pagos del cliente.</p>
            <AccionesPdf
              generar={pdf ? () => pdf.pdfEstadoCuenta(estado) : null}
              nombre={`estado-de-cuenta-${archivo}.pdf`}
              texto="estado de cuenta"
            />
          </section>
          <section className="hoja__acciones" aria-labelledby="doc-paz">
            <h3 id="doc-paz" className="reportes__subsubtitulo">
              Paz y salvo
            </h3>
            {pagados.length === 0 ? (
              <p className="pagina__apoyo">
                Ningún crédito de este cliente tiene paz y salvo todavía. Aparece cuando está pagado
                por completo y sin pagos por verificar.
              </p>
            ) : (
              pagados.map((c) => (
                <div key={c.id} className="hoja__acciones">
                  <p>
                    Crédito del {fechaCorta(c.fecha_inicio)} {c.fecha_inicio.slice(0, 4)} por{' '}
                    <strong className="cifra">{pesosTxt(c.total)}</strong>
                  </p>
                  <AccionesPdf
                    generar={pdf ? () => pdf.pdfPazYSalvo(estado, c) : null}
                    nombre={`paz-y-salvo-${c.id.replaceAll('-', '').slice(-8)}.pdf`}
                    texto="paz y salvo"
                  />
                </div>
              ))
            )}
          </section>
        </>
      )}
    </Hoja>
  );
}
