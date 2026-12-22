import { useState } from 'react';
import { pesosTxt } from '../datos/formato';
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
