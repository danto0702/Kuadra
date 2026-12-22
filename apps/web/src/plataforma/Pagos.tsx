import { useState } from 'react';
import { Link } from 'react-router';
import { pesosTxt } from '../datos/formato';
import { motivoClaro } from '../datos/pagosEnLinea';
import type { PagoEnLineaPlataforma } from '../datos/pagosEnLinea';
import type { PagoPlan } from '../datos/plataforma';
import { ETIQUETA_PAGO } from '../datos/textos';
import { Boton, CampoSelect } from '../ui';
import { Cargando, dia, HojaAccion, useConsulta, usePanel } from './comunes';

type Accion = 'confirmar' | 'rechazar' | 'anular';
const TEXTO: Record<Accion, { titulo: string; boton: string }> = {
  confirmar: { titulo: '¿Confirmar este pago?', boton: 'Confirmar pago' },
  rechazar: { titulo: 'Rechazar pago', boton: 'Rechazar' },
  anular: { titulo: 'Anular pago confirmado', boton: 'Anular' },
};

export function ListaPagos({
  pagos,
  onCambio,
}: {
  pagos: PagoPlan[];
  onCambio(): Promise<void> | void;
}) {
  const { api, enLinea } = usePanel();
  const [elegido, setElegido] = useState<{ pago: PagoPlan; accion: Accion } | null>(null);
  const boton = (pago: PagoPlan, accion: Accion, texto: string) => (
    <Boton
      variante={accion === 'confirmar' ? 'primario' : 'secundario'}
      disabled={!enLinea}
      onClick={() => setElegido({ pago, accion })}
      aria-label={`${texto} pago de ${pesosTxt(pago.monto)}${pago.org_nombre ? ` de ${pago.org_nombre}` : ''}`}
    >
      {texto}
    </Boton>
  );
  return (
    <>
      <ul className="ficha__lista">
        {pagos.map((p) => (
          <li key={p.id} className="ficha__fila">
            <span>
              {p.org_nombre ? <strong>{p.org_nombre} · </strong> : null}
              {p.plan_codigo} {p.ciclo}
              {p.rutas_adicionales > 0 ? ` + ${p.rutas_adicionales} rutas` : ''} · {p.medio}{' '}
              {p.referencia} · {dia(p.reportado_en)}
              {p.periodo_desde ? ` · del ${dia(p.periodo_desde)} al ${dia(p.periodo_hasta)}` : ''}
              {p.credito > 0 ? ` · crédito ${pesosTxt(p.credito)}` : ''}
              {p.motivo ? ` · ${p.motivo}` : ''}
            </span>
            <span className="cifra">{pesosTxt(p.monto)}</span>
            <span className="ficha__estado">{ETIQUETA_PAGO[p.estado]}</span>
            {p.estado === 'reportado' ? (
              <span className="ficha__acciones">
                {boton(p, 'confirmar', 'Confirmar')}
                {boton(p, 'rechazar', 'Rechazar')}
              </span>
            ) : p.estado === 'confirmado' ? (
              <span className="ficha__acciones">{boton(p, 'anular', 'Anular')}</span>
            ) : null}
          </li>
        ))}
      </ul>
      {elegido ? (
        <HojaAccion
          titulo={TEXTO[elegido.accion].titulo}
          accion={TEXTO[elegido.accion].boton}
          motivo={elegido.accion !== 'confirmar'}
          peligro={elegido.accion !== 'confirmar'}
          onCerrar={() => setElegido(null)}
          onConfirmar={async (motivo) => {
            await api.rpc('plataforma_resolver_pago', {
              p_id: elegido.pago.id,
              p_accion: elegido.accion,
              p_motivo: motivo || null,
            });
            await onCambio();
          }}
        >
          <p>
            <strong className="cifra">{pesosTxt(elegido.pago.monto)}</strong> · {elegido.pago.medio}{' '}
            {elegido.pago.referencia}.
            {elegido.accion === 'confirmar'
              ? ' El plan queda vigente de inmediato. Revisa antes que el dinero haya llegado.'
              : ''}
            {elegido.accion === 'anular'
              ? ' La vigencia vuelve a la anterior. Solo se puede anular el último confirmado.'
              : ''}
          </p>
        </HojaAccion>
      ) : null}
    </>
  );
}

export function Pagos() {
  const [estado, setEstado] = useState('reportado');
  const { datos, error, cargar } = useConsulta<PagoPlan[]>('plataforma_pagos', {
    p_estado: estado || null,
  });
  return (
    <>
      <h1 className="pagina__titulo">Pagos</h1>
      <EnLineaPorRevisar />
      <h2 className="mas__subtitulo">Reportados y confirmados</h2>
      <div className="panel__filtros">
        <CampoSelect etiqueta="Estado" value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="reportado">Por confirmar</option>
          <option value="confirmado">Confirmados</option>
          <option value="rechazado">Rechazados</option>
          <option value="anulado">Anulados</option>
          <option value="">Todos</option>
        </CampoSelect>
      </div>
      <Cargando error={error} vacio={!datos} onReintentar={() => void cargar()} />
      {datos?.length === 0 ? <p className="pagina__apoyo">No hay pagos aquí.</p> : null}
      {datos?.length ? <ListaPagos pagos={datos} onCambio={cargar} /> : null}
    </>
  );
}

/** Pagos de Wompi con dinero que no se pudo aplicar solo (o que se anuló). */
function EnLineaPorRevisar() {
  const { api, enLinea } = usePanel();
  const [cerrar, setCerrar] = useState<PagoEnLineaPlataforma | null>(null);
  const { datos, error, cargar } = useConsulta<PagoEnLineaPlataforma[]>('plataforma_en_linea', {
    p_estado: 'por_revisar',
  });
  return (
    <section aria-labelledby="en-linea" className="plan-seccion">
      <h2 id="en-linea" className="mas__subtitulo">
        En línea por revisar
      </h2>
      <p className="pagina__apoyo">
        Comprueba la transacción en Wompi. Si el dinero llegó, registra el pago a mano en la empresa
        o devuélvelo. Cuando quede resuelto, cierra el aviso con una nota: cerrar no registra ni
        devuelve dinero.
      </p>
      <Cargando error={error} vacio={!datos} onReintentar={() => void cargar()} />
      {datos?.length === 0 ? <p className="pagina__apoyo">No hay pagos por revisar.</p> : null}
      {datos?.length ? (
        <ul className="ficha__lista" aria-label="Pagos en línea por revisar">
          {datos.map((p) => (
            <li key={p.referencia} className="ficha__fila">
              <span className="panel__referencia">
                <Link to={`/plataforma/empresas/${p.org_id}`} className="enlace-plan">
                  {p.org_nombre ?? 'Ver empresa'}
                </Link>{' '}
                · {p.plan_codigo} {p.ciclo}
                {p.rutas_adicionales > 0 ? ` + ${p.rutas_adicionales} rutas` : ''} ·{' '}
                {dia(p.creado_en)} · {motivoClaro(p.motivo)} Referencia {p.referencia}
                {p.wompi_id ? ` · transacción ${p.wompi_id}` : ''}
                {p.otras_transacciones?.length
                  ? ` · otras transacciones: ${p.otras_transacciones.join(', ')}`
                  : ''}
              </span>
              <span className="cifra">{pesosTxt(p.monto)}</span>
              <span className="ficha__estado">Por revisar</span>
              <span className="ficha__acciones">
                <Boton
                  variante="secundario"
                  disabled={!enLinea}
                  onClick={() => setCerrar(p)}
                  aria-label={`Cerrar pago en línea de ${pesosTxt(p.monto)}${p.org_nombre ? ` de ${p.org_nombre}` : ''}`}
                >
                  Cerrar
                </Boton>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {cerrar ? (
        <HojaAccion
          titulo="Cerrar pago en línea"
          accion="Cerrar pago"
          motivo
          etiquetaMotivo="Nota de cierre"
          onCerrar={() => setCerrar(null)}
          onConfirmar={async (nota) => {
            await api.rpc('plataforma_cerrar_en_linea', {
              p_referencia: cerrar.referencia,
              p_nota: nota,
            });
            await cargar();
          }}
        >
          <p>
            <strong className="cifra">{pesosTxt(cerrar.monto)}</strong>. Antes de cerrar, deja el
            pago resuelto (registrado a mano o devuelto) y escribe en la nota qué hiciste.
          </p>
        </HojaAccion>
      ) : null}
    </section>
  );
}
