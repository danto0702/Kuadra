import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../../app/contexto';
import { buscarClientes } from '../../datos/busqueda';
import { enlaceWhatsApp, fechaHoraLegible, textoComprobante } from '../../datos/comprobante';
import { pesosTxt } from '../../datos/formato';
import { cargarRecibo } from '../../datos/recibo';
import { conComprobante } from '../../datos/saldo';
import { CampoTexto, Hoja, Icono } from '../../ui';
import { AccionesPdf } from '../AccionesPdf';
import { useModuloPdf } from '../useModuloPdf';

/** El comprobante del último cobro propio, o el de otro cliente cobrado (de lo que hay en el teléfono). */
export function HojaRecibo({ onCerrar }: { onCerrar(): void }) {
  const { db, contexto } = useApp();
  const [consulta, setConsulta] = useState('');
  const [elegido, setElegido] = useState('');
  const perfil = contexto?.perfil_id;

  const cobros = useLiveQuery(async () => {
    const [pagos, clientes] = await Promise.all([db.pagos.toArray(), db.clientes.toArray()]);
    const porId = new Map(clientes.map((c) => [c.id, c]));
    const propios = pagos
      .filter(
        (p) =>
          conComprobante(p) &&
          p.origen !== 'oficina' &&
          (!p.cobrador_id || p.cobrador_id === perfil),
      )
      .sort((a, b) => b.creado_ms - a.creado_ms);
    const grupos = new Map<string, { grupo: string; cliente: string; total: number; ms: number }>();
    for (const p of propios) {
      const g = grupos.get(p.grupo_pago_id);
      if (g) g.total += p.monto;
      else {
        grupos.set(p.grupo_pago_id, {
          grupo: p.grupo_pago_id,
          cliente: p.cliente_id,
          total: p.monto,
          ms: p.creado_ms,
        });
      }
    }
    return [...grupos.values()].flatMap((g) => {
      const cliente = porId.get(g.cliente);
      return cliente ? [{ ...g, datos: cliente }] : [];
    });
  }, [db, perfil]);

  const grupo = elegido || cobros?.[0]?.grupo || '';
  const { pdf } = useModuloPdf();
  const recibo = useLiveQuery(async () => (grupo ? cargarRecibo(db, grupo) : null), [db, grupo]);

  const encontrados = consulta.trim()
    ? (() => {
        const ids = new Set(
          buscarClientes(
            (cobros ?? []).map((c) => c.datos),
            consulta,
          ).map((c) => c.id),
        );
        return (cobros ?? []).filter((c) => ids.has(c.cliente)).slice(0, 8);
      })()
    : [];
  const actual = cobros?.find((c) => c.grupo === grupo);

  return (
    <Hoja titulo="Generar recibo" onCerrar={onCerrar}>
      {cobros && cobros.length === 0 ? (
        <p>
          Aún no tienes cobros en este teléfono. Cuando registres uno, aquí podrás enviar su
          comprobante.
        </p>
      ) : null}
      {recibo && actual ? (
        <section className="recibo" aria-label="Comprobante elegido">
          <p className="pagina__apoyo">{elegido ? 'Cobro elegido' : 'Tu último cobro'}</p>
          <p className="recibo__cliente" data-testid="recibo-cliente">
            {recibo.pdf.cliente} · <span className="cifra">{pesosTxt(actual.total)}</span>
          </p>
          <p className="pagina__apoyo">
            {fechaHoraLegible(recibo.pdf.fecha, recibo.pdf.zonaHoraria)} · N.º {recibo.pdf.numero}
          </p>
          <div className="hoja__acciones">
            <a
              className="boton boton--primario"
              href={enlaceWhatsApp(recibo.telefono, textoComprobante(recibo.pdf))}
              target="_blank"
              rel="noopener"
            >
              <Icono id="whatsapp" />
              <span>Enviar comprobante por WhatsApp</span>
            </a>
            <AccionesPdf
              key={grupo}
              generar={pdf ? () => pdf.pdfRecibo(recibo.pdf) : null}
              nombre={recibo.nombreArchivo}
              texto="comprobante"
            />
          </div>
        </section>
      ) : null}
      {cobros && cobros.length > 0 ? (
        <>
          <CampoTexto
            etiqueta="Buscar el recibo de otro cliente"
            type="search"
            value={consulta}
            onChange={(e) => setConsulta(e.target.value)}
            autoComplete="off"
          />
          <ul className="voz__clientes">
            {encontrados.map((c) => (
              <li key={c.grupo}>
                <button
                  type="button"
                  className="voz__cliente"
                  onClick={() => {
                    setElegido(c.grupo);
                    setConsulta('');
                  }}
                >
                  <strong>{c.datos.apodo || c.datos.nombre}</strong>
                  <span>
                    {pesosTxt(c.total)} · {fechaHoraLegible(new Date(c.ms).toISOString())}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {consulta.trim() && encontrados.length === 0 ? (
            <p className="pagina__apoyo" role="status">
              Nadie con cobro coincide con “{consulta}”.
            </p>
          ) : null}
        </>
      ) : null}
    </Hoja>
  );
}
