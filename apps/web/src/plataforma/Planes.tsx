import { useState } from 'react';
import { aEntero, pesosTxt } from '../datos/formato';
import type { Plan } from '../datos/plataforma';
import { plural } from '../datos/suscripcion';
import { Boton, CampoTexto, Casilla, Tarjeta } from '../ui';
import { Cargando, HojaAccion, useConsulta, usePanel } from './comunes';

export function Planes() {
  const { enLinea } = usePanel();
  const { datos, error, cargar } = useConsulta<Plan[]>('plataforma_planes');
  const [editando, setEditando] = useState<Plan | 'nuevo' | null>(null);
  return (
    <>
      <h1 className="pagina__titulo">Planes</h1>
      <p className="pagina__apoyo">Cambiar un precio no afecta lo que ya está pagado.</p>
      <Boton className="config__accion" disabled={!enLinea} onClick={() => setEditando('nuevo')}>
        Nuevo plan
      </Boton>
      <Cargando error={error} vacio={!datos} onReintentar={() => void cargar()} />
      <ul className="panel__lista" aria-label="Lista de planes">
        {datos?.map((p) => (
          <Tarjeta como="li" key={p.codigo} className="panel__item">
            <div className="panel__item-datos">
              <h2 className="config__nombre">{p.nombre}</h2>
              <p className="pagina__apoyo">
                {p.codigo} · {p.activo ? 'Activo' : 'Desactivado'}
                {p.recomendado ? ' · Recomendado' : ''}
              </p>
            </div>
            <p>
              <strong className="cifra">{pesosTxt(p.precio_mensual)}</strong> al mes ·{' '}
              {pesosTxt(p.precio_anual)} al año · {plural(p.rutas_incluidas, 'ruta')}
              {p.precio_ruta_adicional !== null
                ? ` · adicional ${pesosTxt(p.precio_ruta_adicional)}`
                : ''}
            </p>
            <Boton
              variante="secundario"
              disabled={!enLinea}
              onClick={() => setEditando(p)}
              aria-label={`Editar plan ${p.nombre}`}
            >
              Editar
            </Boton>
          </Tarjeta>
        ))}
      </ul>
      {editando ? (
        <HojaPlan
          plan={editando === 'nuevo' ? null : editando}
          onCerrar={() => setEditando(null)}
          recargar={cargar}
        />
      ) : null}
    </>
  );
}

function HojaPlan({
  plan,
  onCerrar,
  recargar,
}: {
  plan: Plan | null;
  onCerrar(): void;
  recargar(): Promise<void>;
}) {
  const { api } = usePanel();
  const [codigo, setCodigo] = useState(plan?.codigo ?? '');
  const [nombre, setNombre] = useState(plan?.nombre ?? '');
  const [descripcion, setDescripcion] = useState(plan?.descripcion ?? '');
  const [rutas, setRutas] = useState(String(plan?.rutas_incluidas ?? 1));
  const [mensual, setMensual] = useState(String(plan?.precio_mensual ?? ''));
  const [anual, setAnual] = useState(String(plan?.precio_anual ?? ''));
  const [adicional, setAdicional] = useState(String(plan?.precio_ruta_adicional ?? ''));
  const [activo, setActivo] = useState(plan?.activo ?? true);
  const [recomendado, setRecomendado] = useState(plan?.recomendado ?? false);
  const [soporte, setSoporte] = useState(plan?.soporte_prioritario ?? false);
  const [ayuda, setAyuda] = useState(plan?.ayuda_inicial ?? false);
  const numero = (etiqueta: string, valor: string, poner: (v: string) => void, dinero = true) => (
    <CampoTexto
      etiqueta={etiqueta}
      inputMode="numeric"
      value={valor}
      ayuda={dinero && valor ? pesosTxt(aEntero(valor)) : undefined}
      onChange={(e) => poner(e.target.value.replace(/\D/g, ''))}
    />
  );
  return (
    <HojaAccion
      titulo={plan ? `Editar plan ${plan.nombre}` : 'Nuevo plan'}
      accion="Guardar plan"
      onCerrar={onCerrar}
      onConfirmar={async () => {
        await api.rpc('plataforma_guardar_plan', {
          p: {
            codigo: codigo.trim(),
            nombre: nombre.trim(),
            descripcion: descripcion.trim(),
            rutas_incluidas: aEntero(rutas),
            precio_mensual: aEntero(mensual),
            precio_anual: aEntero(anual),
            precio_ruta_adicional: adicional ? aEntero(adicional) : null,
            activo,
            recomendado,
            soporte_prioritario: soporte,
            ayuda_inicial: ayuda,
          },
        });
        await recargar();
      }}
    >
      {plan ? null : (
        <CampoTexto
          etiqueta="Código (no se puede cambiar)"
          ayuda="Minúsculas, números o guion bajo."
          value={codigo}
          onChange={(e) => setCodigo(e.target.value)}
        />
      )}
      <CampoTexto etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} />
      <CampoTexto
        etiqueta="Descripción"
        value={descripcion}
        onChange={(e) => setDescripcion(e.target.value)}
      />
      {numero('Rutas incluidas', rutas, setRutas, false)}
      {numero('Precio mensual en pesos', mensual, setMensual)}
      {numero('Precio anual en pesos', anual, setAnual)}
      {numero('Ruta adicional al mes (vacío: no admite)', adicional, setAdicional)}
      <Casilla checked={activo} onChange={(e) => setActivo(e.target.checked)}>
        Activo
      </Casilla>
      <Casilla checked={recomendado} onChange={(e) => setRecomendado(e.target.checked)}>
        Recomendado
      </Casilla>
      <Casilla checked={soporte} onChange={(e) => setSoporte(e.target.checked)}>
        Soporte prioritario
      </Casilla>
      <Casilla checked={ayuda} onChange={(e) => setAyuda(e.target.checked)}>
        Ayuda con la carga inicial
      </Casilla>
    </HojaAccion>
  );
}
