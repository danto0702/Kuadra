import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { calcularRenovacion, uuidv7 } from '@kuadra/dominio';
import { useApp } from '../app/contexto';
import { useEnLinea } from '../app/useEnLinea';
import { useRuta } from '../app/useRuta';
import { solicitudCredito } from '../datos/creditos';
import type { MetodoDesembolso } from '../datos/creditos';
import { mensajeServidor } from '../datos/errores';
import { aEntero, pesosTxt } from '../datos/formato';
import {
  condicionesDe,
  condicionesDePlantilla,
  formDe,
  FORM_INICIAL,
  planDe,
  resumenCondiciones,
} from '../datos/plantillas';
import type { Condiciones, ErroresCondiciones } from '../datos/plantillas';
import type { FilaRuta } from '../datos/ruta';
import { cuotasConPendientes, saldoDe } from '../datos/saldo';
import type { Plantilla } from '../datos/tipos';
import { Boton, CampoSelect, CampoTexto, Hoja } from '../ui';
import { AvisoTasas, CamposCondiciones } from './CamposCondiciones';
import { PlanVista } from './PlanVista';
import { AvisoError, SinSenal } from './SinSenal';

const A_MANO = '';

type PlantillaLocal = Plantilla & Parameters<typeof condicionesDePlantilla>[0];

/** Crédito nuevo, o renovación de uno de los activos (solo su saldo). Primero se revisa el plan y luego se confirma. */
export function HojaCredito({
  fila,
  renovarId,
  onCerrar,
}: {
  fila: FilaRuta;
  renovarId: string | null;
  onCerrar(): void;
}) {
  const renovar = renovarId !== null;
  const { api, db, contexto, sync } = useApp();
  const enLinea = useEnLinea();
  const { caja, hoy } = useRuta();
  const plantillas = useLiveQuery(() => db.plantillas.toArray(), [db]) as
    PlantillaLocal[] | undefined;
  const sinEnviar = useLiveQuery(
    async () =>
      (await db.pagos.where('cliente_id').equals(fila.cliente.id).toArray()).some(
        (p) => p.estado === 'pendiente',
      ),
    [db, fila.cliente.id],
  );
  // El mismo id en cada intento: un doble toque o un reintento no crean dos créditos.
  const id = useRef(uuidv7());
  const enviando = useRef(false);
  const anterior = useRef(renovarId);
  // Solo lo que falta del crédito que se renueva, con lo cobrado y sin enviar.
  const saldoAnterior = useLiveQuery(async () => {
    if (!renovarId) return 0;
    const cuotas = await db.cuotas.where('credito_id').equals(renovarId).toArray();
    const pagos = await db.pagos.where('credito_id').equals(renovarId).toArray();
    return saldoDe(cuotasConPendientes(cuotas, pagos).get(renovarId) ?? []);
  }, [db, renovarId]);
  const [plantillaId, setPlantillaId] = useState<string | null>(null);
  const [form, setForm] = useState(FORM_INICIAL);
  const [capital, setCapital] = useState('');
  const [fecha, setFecha] = useState<string | null>(null);
  const [metodo, setMetodo] = useState<MetodoDesembolso | null>(null);
  const [revisando, setRevisando] = useState(false);
  const [errores, setErrores] = useState<ErroresCondiciones & { capital?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  // El saldo que se compensa debe ser el del servidor: se sincroniza al abrir.
  useEffect(() => {
    if (renovar) void sync.descargarFresca();
  }, [renovar, sync]);

  // Al pasar al plan (o volver), la hoja arranca desde arriba.
  const cuerpo = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    cuerpo.current?.closest('[role=dialog]')?.scrollTo?.(0, 0);
  }, [revisando]);

  const inicio = fecha ?? hoy;
  const elegida = plantillaId ?? plantillas?.[0]?.id ?? A_MANO;
  const plantilla = plantillas?.find((p) => p.id === elegida);
  const condiciones: Condiciones | null = plantilla
    ? condicionesDePlantilla(plantilla)
    : condicionesDe(form).condiciones;
  const valor = aEntero(capital);
  const saldo = renovar
    ? (saldoAnterior ?? fila.creditos.find((c) => c.credito.id === renovarId)?.saldo ?? 0)
    : 0;
  const debe = fila.saldoTotal;
  const activos = fila.creditos.length;
  const puedeEfectivo = !!caja && (caja.estado !== 'precerrada' || contexto?.rol !== 'cobrador');
  const entrega: MetodoDesembolso =
    metodo && (metodo !== 'efectivo' || puedeEfectivo)
      ? metodo
      : puedeEfectivo
        ? 'efectivo'
        : 'transferencia';
  const vista = condiciones ? planDe(condiciones, valor, inicio) : null;
  const efectivo =
    renovar && valor >= saldo && valor > 0
      ? calcularRenovacion({ saldoPendienteAnterior: saldo, nuevoCapital: valor }).efectivoAEntregar
      : valor;
  const cupo = fila.cliente.cupo ?? 0;

  function revisar(e: FormEvent) {
    e.preventDefault();
    const faltan: typeof errores = plantilla ? {} : condicionesDe(form).errores;
    if (valor <= 0) faltan.capital = 'Escribe cuánto vas a prestar.';
    else if (renovar && valor < saldo) {
      faltan.capital = `Debe ser al menos el saldo que falta: ${pesosTxt(saldo)}.`;
    }
    setErrores(faltan);
    setError(null);
    setAviso(null);
    if (Object.keys(faltan).length > 0) return;
    if (vista?.error) setError(vista.error);
    else if (vista?.plan) setRevisando(true);
  }

  async function confirmar() {
    if (enviando.current || !condiciones || !vista?.plan) return;
    if (renovar && sinEnviar) {
      setError('Este cliente tiene pagos sin enviar. Sincroniza antes de renovar.');
      return;
    }
    enviando.current = true;
    setGuardando(true);
    setError(null);
    setAviso(null);
    try {
      if (renovar) {
        await sync.descargarFresca();
        const cuotas = await db.cuotas.where('credito_id').equals(anterior.current!).toArray();
        const actual = cuotas.reduce((s, q) => s + q.valor - q.pagado, 0);
        if (actual !== saldo) {
          setAviso('El saldo cambió mientras revisabas. Mira las cifras y confirma de nuevo.');
          return;
        }
      }
      await api.rpc(renovar ? 'renovar_credito' : 'crear_credito', {
        p: solicitudCredito({
          id: id.current,
          orgId: contexto!.org_id,
          clienteId: fila.cliente.id,
          rutaId: contexto!.ruta_id,
          plantillaId: plantilla?.id ?? null,
          condiciones,
          capital: valor,
          fechaInicio: inicio,
          plan: vista.plan,
          metodo: entrega,
          sesionCajaId: caja?.id ?? null,
          refinanciadoDesdeId: renovar ? anterior.current! : undefined,
        }),
      });
      await sync.descargarFresca();
      onCerrar();
    } catch (err) {
      setError(mensajeServidor(err, 'No pudimos guardar el crédito. Vuelve a intentarlo.'));
    } finally {
      enviando.current = false;
      setGuardando(false);
    }
  }

  return (
    <Hoja titulo={renovar ? 'Renovar crédito' : 'Nuevo crédito'} onCerrar={onCerrar}>
      <p className="pagina__apoyo" ref={cuerpo}>
        {fila.cliente.apodo || fila.cliente.nombre}
      </p>
      {!enLinea ? <SinSenal para="crear créditos" /> : null}
      {fila.cliente.bloqueado ? (
        <p className="banner" role="alert">
          <span>Cliente bloqueado: solo un administrador puede prestarle.</span>
        </p>
      ) : null}
      {aviso ? (
        <p className="banner" role="alert">
          <span>{aviso}</span>
        </p>
      ) : null}
      {revisando && condiciones && vista?.plan ? (
        <div className="formulario">
          <p>
            Prestas <strong className="cifra">{pesosTxt(valor)}</strong> ·{' '}
            {resumenCondiciones(condiciones)}
          </p>
          <dl className="plan__totales">
            {renovar ? (
              <div>
                <dt>Saldo que se compensa</dt>
                <dd className="cifra" data-testid="saldo-compensa">
                  {pesosTxt(saldo)}
                </dd>
              </div>
            ) : null}
            <div className="plan__destacado">
              <dt>{entrega === 'efectivo' ? 'Efectivo que entregas' : 'Dinero que entregas'}</dt>
              <dd className="cifra" data-testid="efectivo-entrega">
                {pesosTxt(efectivo)}
              </dd>
            </div>
          </dl>
          <p className="pagina__apoyo">
            {entrega === 'efectivo'
              ? 'El efectivo sale de la caja abierta de esta ruta.'
              : entrega === 'transferencia'
                ? 'Lo entregas por transferencia: no mueve la caja.'
                : 'No se registra entrega de dinero.'}
          </p>
          <PlanVista plan={vista.plan} titulo="Plan de cuotas" />
          <AvisoError texto={error} />
          <div className="hoja__acciones">
            <Boton cargando={guardando} disabled={!enLinea} onClick={() => void confirmar()}>
              {renovar ? 'Confirmar renovación' : 'Confirmar crédito'}
            </Boton>
            <Boton variante="secundario" onClick={() => setRevisando(false)}>
              Cambiar datos
            </Boton>
          </div>
        </div>
      ) : (
        <form className="formulario" onSubmit={revisar} noValidate>
          {!renovar && activos > 0 ? (
            <p data-testid="ya-debe">
              Ya tiene {activos === 1 ? 'un crédito activo' : `${activos} créditos activos`}: debe{' '}
              <strong className="cifra">{pesosTxt(debe)}</strong>. El nuevo se suma a ese saldo.
            </p>
          ) : null}
          {renovar ? (
            <p>
              Saldo que falta por pagar <strong className="cifra">{pesosTxt(saldo)}</strong>. Se
              descuenta del crédito nuevo.
            </p>
          ) : null}
          <CampoTexto
            etiqueta="Valor a prestar"
            ayuda={
              valor > 0
                ? `${pesosTxt(valor)}${cupo > 0 && valor > cupo ? `. Supera el cupo de ${pesosTxt(cupo)}.` : ''}${cupo > 0 && debe > 0 ? ` Ya debe ${pesosTxt(debe)}.` : ''}`
                : cupo > 0
                  ? `Cupo del cliente: ${pesosTxt(cupo)}${debe > 0 ? `. Ya debe ${pesosTxt(debe)}.` : ''}`
                  : undefined
            }
            inputMode="numeric"
            autoComplete="off"
            value={capital}
            error={errores.capital}
            onChange={(e) => setCapital(e.target.value.replace(/\D/g, ''))}
          />
          <CampoSelect
            etiqueta="Plantilla"
            value={elegida}
            onChange={(e) => {
              setPlantillaId(e.target.value);
              if (e.target.value === A_MANO && plantilla) {
                setForm(formDe(condicionesDePlantilla(plantilla)));
              }
            }}
          >
            {(plantillas ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
            <option value={A_MANO}>Escribir las condiciones a mano</option>
          </CampoSelect>
          {plantilla && condiciones ? (
            <>
              <p className="pagina__apoyo">{resumenCondiciones(condiciones)}</p>
              <AvisoTasas />
            </>
          ) : (
            <CamposCondiciones form={form} errores={errores} onCambio={setForm} />
          )}
          <CampoTexto
            etiqueta="Fecha de inicio"
            ayuda="La primera cuota vence un periodo después."
            type="date"
            value={inicio}
            onChange={(e) => setFecha(e.target.value || null)}
          />
          <CampoSelect
            etiqueta="Cómo entregas el dinero"
            ayuda={puedeEfectivo ? undefined : 'No hay caja abierta para entregar en efectivo.'}
            value={entrega}
            onChange={(e) => setMetodo(e.target.value as MetodoDesembolso)}
          >
            {puedeEfectivo ? <option value="efectivo">Efectivo de la caja abierta</option> : null}
            <option value="transferencia">Transferencia</option>
            <option value="ninguno">Ninguno (ya se entregó o es una venta)</option>
          </CampoSelect>
          <AvisoError texto={error} />
          <div className="hoja__acciones">
            <Boton type="submit" disabled={!enLinea}>
              Ver plan de cuotas
            </Boton>
            <Boton variante="fantasma" onClick={onCerrar}>
              Cancelar
            </Boton>
          </div>
        </form>
      )}
    </Hoja>
  );
}
