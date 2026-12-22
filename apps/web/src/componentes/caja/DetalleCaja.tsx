import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { uuidv7, pesos } from '@kuadra/dominio';
import { useApp } from '../../app/contexto';
import { aEntero, fechaCorta, pesosTxt } from '../../datos/formato';
import { CATEGORIAS_GASTO } from '../../datos/operaciones';
import type { ResumenCaja, Tratamiento } from '../../datos/tipos';
import { Boton, CampoTexto, CifraPesos, Hoja, Icono, Tarjeta } from '../../ui';
import { Diferencia, Ecuacion, mensajeError } from './comunes';
import { useSuscripcion } from '../../app/useSuscripcion';

const CATEGORIAS = new Map<string, string>(CATEGORIAS_GASTO);
const ESTADOS = { abierta: 'Abierta', precerrada: 'En precierre', cerrada: 'Cerrada' };
const TRATAMIENTOS: Record<Tratamiento, string> = {
  descuento_cobrador: 'Descontado al cobrador',
  novedad_justificada: 'Novedad justificada',
  sobrante: 'Sobrante registrado',
};

/** Resumen de una caja, pendientes y cierre. */
export function DetalleCaja({ sesionId, onVolver }: { sesionId: string; onVolver(): void }) {
  const { soloLectura } = useSuscripcion();
  const { api } = useApp();
  const [caja, setCaja] = useState<ResumenCaja | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [foto, setFoto] = useState<{ url: string; alt: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(async () => {
    try {
      setCaja((await api.rpc('resumen_caja', { p_sesion_id: sesionId })) as ResumenCaja);
    } catch (err) {
      setError(mensajeError(err, 'No pudimos cargar la caja.'));
    }
  }, [api, sesionId]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function accion(nombre: string, args: Record<string, unknown>): Promise<boolean> {
    setError(null);
    setOcupado(true);
    try {
      await api.rpc(nombre, args);
      await cargar();
      return true;
    } catch (err) {
      setError(mensajeError(err, 'No pudimos completar la acción.'));
      return false;
    } finally {
      setOcupado(false);
    }
  }

  async function verFoto(path: string, alt: string) {
    setError(null);
    try {
      setFoto({ url: await api.urlArchivo(path), alt });
    } catch (err) {
      setError(mensajeError(err, 'La foto aún no ha llegado.'));
    }
  }

  const gastos = caja?.gastos?.filter((g) => g.estado === 'pendiente') ?? [];
  const entregas =
    caja?.movimientos?.filter(
      (m) => m.tipo === 'entrega_parcial' && m.estado === 'por_confirmar',
    ) ?? [];
  const abierta = caja && caja.sesion.estado !== 'cerrada';

  return (
    <>
      <div className="ruta__cabeza">
        <h1 className="pagina__titulo">{caja ? caja.sesion.ruta_nombre : 'Caja'}</h1>
        <Boton variante="secundario" onClick={onVolver}>
          Volver al panel
        </Boton>
      </div>
      {error ? (
        <p className="banner" role="alert">
          <Icono id="alert" />
          <span>{error}</span>
        </p>
      ) : null}
      {!caja ? (
        <p className="pagina__apoyo">Cargando caja…</p>
      ) : (
        <div className="caja-detalle">
          <p className="pagina__apoyo caja-detalle__ancho">
            {caja.sesion.cobrador_nombre} · {fechaCorta(caja.sesion.fecha)} ·{' '}
            <strong>{ESTADOS[caja.sesion.estado]}</strong>
          </p>

          <Tarjeta className="ficha__bloque" aria-labelledby="detalle-resumen">
            <h2 id="detalle-resumen" className="mas__subtitulo">
              Resumen
            </h2>
            {caja.terminos && caja.esperado !== null ? (
              <Ecuacion terminos={caja.terminos} esperado={caja.esperado} />
            ) : null}
            {caja.declarado !== null ? (
              <p>
                Declarado por el cobrador: <CifraPesos valor={pesos(caja.declarado)} />
              </p>
            ) : null}
            {caja.informativos && caja.informativos.digitales_por_verificar > 0 ? (
              <p className="pagina__apoyo">
                Digitales por verificar: {caja.informativos.digitales_por_verificar} (
                {pesosTxt(caja.informativos.digitales_monto)}). No impiden cerrar.
              </p>
            ) : null}
          </Tarjeta>

          {abierta ? (
            <>
              <Tarjeta className="ficha__bloque" aria-labelledby="detalle-pendientes">
                <h2 id="detalle-pendientes" className="mas__subtitulo">
                  Pendientes
                </h2>
                {gastos.length + entregas.length === 0 ? (
                  <p className="pagina__apoyo">No hay nada pendiente.</p>
                ) : (
                  <ul className="ficha__lista">
                    {gastos.map((g) => {
                      const nombre = CATEGORIAS.get(g.categoria) ?? g.categoria;
                      return (
                        <li key={g.id} className="ficha__fila">
                          <span>
                            Gasto por aprobar · {nombre}
                            {g.nota ? ` · ${g.nota}` : ''}
                          </span>
                          <span className="cifra">{pesosTxt(g.monto)}</span>
                          <span className="ficha__acciones">
                            {g.foto_path ? (
                              <Boton
                                variante="fantasma"
                                icono="camera"
                                onClick={() => void verFoto(g.foto_path!, `Recibo de ${nombre}`)}
                              >
                                Ver recibo
                              </Boton>
                            ) : null}
                            <Boton
                              variante="secundario"
                              disabled={ocupado || soloLectura}
                              onClick={() =>
                                void accion('resolver_gasto', {
                                  p_gasto_id: g.id,
                                  p_aprobar: true,
                                })
                              }
                            >
                              Aprobar gasto
                            </Boton>
                            <Boton
                              variante="peligro"
                              disabled={ocupado || soloLectura}
                              onClick={() =>
                                void accion('resolver_gasto', {
                                  p_gasto_id: g.id,
                                  p_aprobar: false,
                                })
                              }
                            >
                              Rechazar gasto
                            </Boton>
                          </span>
                        </li>
                      );
                    })}
                    {entregas.map((m) => (
                      <li key={m.id} className="ficha__fila">
                        <span>Entrega por confirmar{m.nota ? ` · ${m.nota}` : ''}</span>
                        <span className="cifra">{pesosTxt(m.monto)}</span>
                        <span className="ficha__acciones">
                          <Boton
                            variante="secundario"
                            disabled={ocupado || soloLectura}
                            onClick={() =>
                              void accion('confirmar_entrega', {
                                p_movimiento_id: m.id,
                                p_recibida: true,
                              })
                            }
                          >
                            La recibí
                          </Boton>
                          <Boton
                            variante="peligro"
                            disabled={ocupado || soloLectura}
                            onClick={() =>
                              void accion('confirmar_entrega', {
                                p_movimiento_id: m.id,
                                p_recibida: false,
                                p_motivo: 'No se recibió el dinero',
                              })
                            }
                          >
                            No la recibí
                          </Boton>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Tarjeta>

              <FormCierre
                caja={caja}
                bloqueada={gastos.length + entregas.length > 0}
                ocupado={ocupado}
                onCerrar={(args) => accion('cerrar_caja', args)}
              />
              <FormMovimiento
                ocupado={ocupado}
                onGuardar={(tipo, monto) =>
                  accion('registrar_movimiento_caja', {
                    p: { id: uuidv7(), sesion_caja_id: sesionId, tipo, monto },
                  })
                }
              />
            </>
          ) : (
            <Tarjeta className="ficha__bloque" aria-labelledby="detalle-cierre">
              <h2 id="detalle-cierre" className="mas__subtitulo">
                Caja cerrada
              </h2>
              <p>
                Efectivo recibido: <CifraPesos valor={pesos(caja.contado ?? 0)} />
              </p>
              <p>
                <Diferencia valor={caja.diferencia ?? 0} />
                {caja.tratamiento ? ` · ${TRATAMIENTOS[caja.tratamiento]}` : ''}
              </p>
              {caja.nota_cierre ? <p className="pagina__apoyo">{caja.nota_cierre}</p> : null}
            </Tarjeta>
          )}
        </div>
      )}
      {foto ? (
        <Hoja titulo={foto.alt} onCerrar={() => setFoto(null)}>
          <img className="caja-detalle__recibo" src={foto.url} alt={foto.alt} />
        </Hoja>
      ) : null}
    </>
  );
}

function FormCierre({
  caja,
  bloqueada,
  ocupado,
  onCerrar,
}: {
  caja: ResumenCaja;
  bloqueada: boolean;
  ocupado: boolean;
  onCerrar(args: Record<string, unknown>): Promise<boolean>;
}) {
  const { soloLectura } = useSuscripcion();
  const [contado, setContado] = useState(caja.declarado === null ? '' : String(caja.declarado));
  const [tratamiento, setTratamiento] = useState<Tratamiento | ''>('');
  const [nota, setNota] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  const diferencia = contado === '' ? null : aEntero(contado) - (caja.esperado ?? 0);
  const falta = diferencia !== null && diferencia < 0;
  const sobra = diferencia !== null && diferencia > 0;

  function revisar(e: FormEvent) {
    e.preventDefault();
    if (contado === '') setError('Escribe el efectivo que recibiste.');
    else if (falta && !tratamiento) setError('Elige qué hacer con el faltante.');
    else if (falta && tratamiento === 'novedad_justificada' && !nota.trim()) {
      setError('Escribe la nota de la novedad.');
    } else if (sobra && !nota.trim()) setError('Escribe una nota sobre el sobrante.');
    else {
      setError(null);
      setConfirmar(true);
    }
  }

  return (
    <Tarjeta className="ficha__bloque" aria-labelledby="detalle-cerrar">
      <h2 id="detalle-cerrar" className="mas__subtitulo">
        Cerrar caja
      </h2>
      <form className="formulario" onSubmit={revisar} noValidate>
        <CampoTexto
          etiqueta="Efectivo recibido en pesos"
          inputMode="numeric"
          autoComplete="off"
          value={contado}
          onChange={(e) => setContado(e.target.value.replace(/\D/g, ''))}
          ayuda={contado ? pesosTxt(aEntero(contado)) : undefined}
        />
        {diferencia !== null ? (
          <p role="status">
            <Diferencia valor={diferencia} />
          </p>
        ) : null}
        {falta ? (
          <fieldset className="opciones">
            <legend className="campo__etiqueta">Tratamiento del faltante</legend>
            {(
              [
                ['descuento_cobrador', 'Descontar al cobrador'],
                ['novedad_justificada', 'Novedad justificada'],
              ] as const
            ).map(([valor, texto]) => (
              <label
                key={valor}
                className={`opcion ${tratamiento === valor ? 'opcion--activa' : ''}`}
              >
                <input
                  type="radio"
                  name="tratamiento"
                  value={valor}
                  checked={tratamiento === valor}
                  onChange={() => setTratamiento(valor)}
                />
                <span>{texto}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {falta || sobra ? (
          <CampoTexto
            etiqueta={sobra || tratamiento === 'novedad_justificada' ? 'Nota' : 'Nota (opcional)'}
            autoComplete="off"
            value={nota}
            onChange={(e) => setNota(e.target.value)}
          />
        ) : null}
        {bloqueada ? (
          <p className="pagina__apoyo">Resuelve los pendientes para poder cerrar.</p>
        ) : null}
        {error ? (
          <p className="campo__error" role="alert">
            {error}
          </p>
        ) : null}
        <Boton type="submit" disabled={bloqueada || ocupado || soloLectura}>
          Cerrar caja
        </Boton>
      </form>
      {confirmar ? (
        <Hoja titulo="¿Cerrar la caja?" onCerrar={() => setConfirmar(false)}>
          <p>
            Recibes <strong className="cifra">{pesosTxt(aEntero(contado))}</strong>. La caja queda
            congelada y no se puede volver a abrir.
          </p>
          <div className="hoja__acciones">
            <Boton
              onClick={() => {
                setConfirmar(false);
                void onCerrar({
                  p_sesion_id: caja.sesion.id,
                  p_efectivo_contado: aEntero(contado),
                  p_tratamiento: falta ? tratamiento : null,
                  p_nota: falta || sobra ? nota.trim() || null : null,
                });
              }}
            >
              Sí, cerrar
            </Boton>
            <Boton variante="secundario" onClick={() => setConfirmar(false)}>
              Cancelar
            </Boton>
          </div>
        </Hoja>
      ) : null}
    </Tarjeta>
  );
}

function FormMovimiento({
  ocupado,
  onGuardar,
}: {
  ocupado: boolean;
  onGuardar(tipo: 'inyeccion' | 'entrega_parcial', monto: number): Promise<boolean>;
}) {
  const { soloLectura } = useSuscripcion();
  const [monto, setMonto] = useState('');
  const guardar = async (tipo: 'inyeccion' | 'entrega_parcial') => {
    const v = aEntero(monto);
    if (v > 0 && (await onGuardar(tipo, v))) setMonto('');
  };
  return (
    <Tarjeta className="ficha__bloque" aria-labelledby="detalle-movimiento">
      <h2 id="detalle-movimiento" className="mas__subtitulo">
        Movimiento de efectivo
      </h2>
      <CampoTexto
        etiqueta="Valor del movimiento en pesos"
        inputMode="numeric"
        autoComplete="off"
        value={monto}
        onChange={(e) => setMonto(e.target.value.replace(/\D/g, ''))}
        ayuda={monto ? pesosTxt(aEntero(monto)) : undefined}
      />
      <div className="ficha__acciones">
        <Boton
          variante="secundario"
          disabled={ocupado || soloLectura || !monto}
          onClick={() => void guardar('inyeccion')}
        >
          Entregué más base
        </Boton>
        <Boton
          variante="secundario"
          disabled={ocupado || soloLectura || !monto}
          onClick={() => void guardar('entrega_parcial')}
        >
          Recibí una entrega
        </Boton>
      </div>
    </Tarjeta>
  );
}
