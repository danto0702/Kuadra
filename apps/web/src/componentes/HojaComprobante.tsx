import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/contexto';
import { enlaceWhatsApp, textoComprobante } from '../datos/comprobante';
import { pesosTxt } from '../datos/formato';
import { cargarRecibo } from '../datos/recibo';
import { Hoja, Icono } from '../ui';
import { AccionesPdf } from './AccionesPdf';
import { useModuloPdf } from './useModuloPdf';

/** Reenvío del comprobante de un cobro: PDF o texto por WhatsApp. Funciona sin señal. */
export function HojaComprobante({ grupoId, onCerrar }: { grupoId: string; onCerrar(): void }) {
  const { db } = useApp();
  const recibo = useLiveQuery(() => cargarRecibo(db, grupoId), [db, grupoId]);
  const { pdf, fallo } = useModuloPdf();
  return (
    <Hoja titulo="Comprobante de pago" onCerrar={onCerrar}>
      {recibo === undefined ? (
        <p className="pagina__apoyo">Preparando…</p>
      ) : recibo === null ? (
        <p className="pagina__apoyo">Este pago fue anulado o rechazado: no tiene comprobante.</p>
      ) : (
        <>
          <p>
            N.º <strong className="cifra">{recibo.pdf.numero}</strong> · {recibo.pdf.cliente}
          </p>
          <p>
            Recibido{' '}
            <strong className="cifra">
              {pesosTxt(recibo.pdf.partes.reduce((s, p) => s + p.monto, 0))}
            </strong>
          </p>
          <p>
            {recibo.pdf.saldoEtiqueta}:{' '}
            <strong className="cifra">{pesosTxt(recibo.pdf.saldo)}</strong>
          </p>
          {recibo.pdf.partes.some((p) => p.porVerificar) ? (
            <p className="pagina__apoyo">La parte digital sale como “Por verificar”.</p>
          ) : null}
          {fallo ? (
            <p className="campo__error" role="alert">
              No pudimos preparar el PDF. Cierra y vuelve a intentarlo.
            </p>
          ) : null}
          <div className="hoja__acciones">
            <AccionesPdf
              generar={pdf ? () => pdf.pdfRecibo(recibo.pdf) : null}
              nombre={recibo.nombreArchivo}
              texto="comprobante"
            />
            <a
              className="boton boton--secundario"
              href={enlaceWhatsApp(recibo.telefono, textoComprobante(recibo.pdf))}
              target="_blank"
              rel="noopener"
            >
              <Icono id="whatsapp" />
              <span>Enviar texto por WhatsApp</span>
            </a>
          </div>
          <p className="campo__ayuda">Este comprobante no es una factura electrónica.</p>
        </>
      )}
    </Hoja>
  );
}
