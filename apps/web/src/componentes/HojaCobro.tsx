import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp, useConfig, useEstadoSync, useOrg, useReconectar } from '../app/contexto';
import { useAhora } from '../app/useRuta';
import { enlaceWhatsApp, textoComprobante } from '../datos/comprobante';
import { aEntero, fechaCorta, pesosTxt } from '../datos/formato';
import { comprimirFoto } from '../datos/imagen';
import {
  MOTIVOS_ANULACION,
  dentroDeVentana,
  deshacerCobro,
  registrarCobro,
  ventanaAnulacionMin,
} from '../datos/operaciones';
import type { ParteCobro } from '../datos/operaciones';
import { etiquetasCreditos } from '../datos/ruta';
import type { FilaRuta } from '../datos/ruta';
import { cruzarPartes, repartirCobro } from '@kuadra/dominio';
import { RepartoCreditos } from './RepartoCreditos';
import type { CuentaDestino, PagoLocal } from '../datos/tipos';
import { obtenerUbicacion } from '../datos/ubicacion';
import { Boton, Casilla, Hoja, Icono, CampoTexto, TecladoNumerico, useEnLinea } from '../ui';
import { AccionesPdf } from './AccionesPdf';
import { PantallaQr } from './PantallaQr';
import { useModuloPdf } from './useModuloPdf';
import { cargarRecibo, numeroComprobante } from '../datos/recibo';
import { pagoRepetido } from '../datos/repetidos';
import { MONTO_BAJO } from '../datos/voz/interpretar';
import { ResumenVoz } from './asistente/ResumenVoz';

type Metodo = 'efectivo' | 'digital' | 'mixto';
type Editando = 'total' | 'efectivo' | 'credito' | null;

const BANCOS_DEFECTO = ['Nequi', 'Daviplata', 'Bancolombia', 'Bre-B'];

function nombreDe(f: FilaRuta): string {
  return f.cliente.apodo || f.cliente.nombre;
}

interface Resultado {
  grupo: string;
  total: number;
  saldoNuevo: number;
  creadoIso: string;
  partes: ParteCobro[];
  reparto?: { etiqueta: string; monto: number }[];
}

/** Lo que llegó por el asistente: la hoja abre llena y la persona confirma. */
export interface CobroPorVoz {
  monto: number;
  metodo: Metodo;
  banco: string;
  /** Avisos que no dependen de lo que se corrija aquí (p. ej. se dijo «ayer»). */
  avisos: string[];
}

/** Cobro en ≤3 toques: Cobrar -> método -> Confirmar. Todo se guarda en el teléfono primero. */
export function HojaCobro({
  fila,
  onCerrar,
  voz,
  onRegistrado,
}: {
  fila: FilaRuta;
  onCerrar(): void;
  voz?: CobroPorVoz;
  onRegistrado?(): void;
}) {
  const { entorno, api, db, contexto, sync } = useApp();
  const config = useConfig();
  const org = useOrg();
  const saldoCredito = fila.saldoTotal;
  const varios = fila.creditos.length > 1;
  const etiquetas = useMemo(
    () => etiquetasCreditos(fila.creditos.map((c) => c.credito)),
    [fila.creditos],
  );
  // Reparto elegido a mano; sin él se paga primero lo más antiguo.
  const [manual, setManual] = useState<Record<string, number> | null>(null);
  const [metodo, setMetodo] = useState<Metodo | null>(voz?.metodo ?? null);
  const [monto, setMonto] = useState(voz?.monto ?? Math.min(fila.montoSugerido, saldoCredito));
  const [efectivo, setEfectivo] = useState(voz?.metodo === 'mixto' ? Math.floor(voz.monto / 2) : 0);
  const [editando, setEditando] = useState<Editando>(null);
  const [creditoEditado, setCreditoEditado] = useState('');
  const [buffer, setBuffer] = useState('');
  const [cuenta, setCuenta] = useState<CuentaDestino | null>(null);
  const [banco, setBanco] = useState(voz?.banco ?? '');
  const [entendido, setEntendido] = useState(false);
  const [bancoOtro, setBancoOtro] = useState('');
  const [referencia, setReferencia] = useState('');
  const [foto, setFoto] = useState<Blob | null>(null);
  const [avisoFoto, setAvisoFoto] = useState('');
  const [verQr, setVerQr] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [resultado, setResultado] = useState<Resultado | null>(null);

  const bancos = useMemo(
    () => (config.bancos && config.bancos.length > 0 ? config.bancos : BANCOS_DEFECTO),
    [config.bancos],
  );
  const nombre = nombreDe(fila);
  const fotoObligatoria = config.foto_comprobante_obligatoria === true;
  const parteDigital = metodo === 'mixto' ? monto - efectivo : monto;
  const requiereDigital = metodo === 'digital' || metodo === 'mixto';

  // Solo por voz: lo que merece una segunda mirada antes de confirmar.
  const repetido = useLiveQuery(
    async () =>
      voz
        ? pagoRepetido(
            await db.pagos.where('cliente_id').equals(fila.cliente.id).toArray(),
            monto,
            Date.now(),
          )
        : false,
    [db, fila.cliente.id, monto],
  );
  const alertas = voz
    ? [
        ...voz.avisos,
        ...(monto > 0 && monto < MONTO_BAJO
          ? [`${pesosTxt(monto)} parece muy poco. Si eran miles, toca «Editar monto».`]
          : []),
        ...(repetido
          ? ['Hace unos minutos ya registraste un cobro igual a este cliente. No lo repitas.']
          : []),
      ]
    : [];

  const reparto: Record<string, number> =
    manual ??
    Object.fromEntries(
      repartirCobro(
        fila.creditos.map((c) => ({ creditoId: c.credito.id, cuotas: c.cuotas })),
        Math.min(monto, saldoCredito),
      ).reparto.map((r) => [r.creditoId, r.monto]),
    );

  function fijarMonto(v: number) {
    setMonto(v);
    if (metodo === 'mixto' && efectivo >= v) setEfectivo(Math.floor(v / 2));
  }

  function fijarReparto(nuevo: Record<string, number>) {
    setManual(nuevo);
    fijarMonto(Object.values(nuevo).reduce((s, v) => s + v, 0));
    setError(null);
  }

  function elegirMetodo(m: Metodo) {
    setMetodo(m);
    setError(null);
    if (m === 'mixto') setEfectivo((e) => (e > 0 && e < monto ? e : Math.floor(monto / 2)));
  }

  function abrirTeclado(que: Editando) {
    setBuffer('');
    setEditando(que);
    setError(null);
  }

  function cerrarTeclado(guardar: boolean) {
    if (guardar && buffer) {
      const v = aEntero(buffer);
      if (editando === 'total') {
        setManual(null);
        fijarMonto(v);
      } else if (editando === 'credito') {
        const saldo = fila.creditos.find((c) => c.credito.id === creditoEditado)?.saldo ?? 0;
        fijarReparto({ ...reparto, [creditoEditado]: Math.min(v, saldo) });
      } else setEfectivo(v);
    }
    setEditando(null);
  }

  async function alElegirFoto(archivo: File | undefined) {
    setFoto(null);
    setAvisoFoto('');
    if (!archivo) return;
    setAvisoFoto('Preparando la foto…');
    const comprimida = await comprimirFoto(archivo);
    setFoto(comprimida);
    setAvisoFoto(
      comprimida
        ? `Foto lista (${Math.round(comprimida.size / 1024)} KB). Se enviará cuando haya señal.`
        : 'No pudimos preparar la foto. Inténtalo de nuevo.',
    );
  }

  async function confirmar() {
    if (!metodo || guardando) return;
    setError(null);
    const bancoFinal = banco === 'Otro' ? bancoOtro.trim() : banco;
    const digital = {
      cuenta_destino: cuenta ?? undefined,
      banco: bancoFinal,
      referencia,
      foto,
    };
    let partes: ParteCobro[];
    if (metodo === 'efectivo') partes = [{ metodo: 'efectivo', monto }];
    else if (metodo === 'digital') partes = [{ metodo: 'digital', monto, ...digital }];
    else {
      if (efectivo <= 0 || efectivo >= monto) {
        setError('En un pago mixto, el efectivo debe ser mayor que cero y menor que el total.');
        return;
      }
      partes = [
        { metodo: 'efectivo', monto: efectivo },
        { metodo: 'digital', monto: monto - efectivo, ...digital },
      ];
    }
    if (metodo !== 'efectivo' && fotoObligatoria && !foto) {
      setError('Toma la foto del comprobante para continuar.');
      return;
    }
    if (alertas.length > 0 && !entendido) {
      setError('Revisa los avisos y marca la casilla para confirmar.');
      return;
    }
    const credito = fila.credito;
    if (!credito) return;
    let abonos: { credito_id: string; monto: number }[] | null = null;
    if (varios) {
      if (monto > saldoCredito) return setError('El monto supera lo que debe el cliente.');
      abonos = fila.creditos.flatMap((c) => {
        const v = reparto[c.credito.id] ?? 0;
        return v > 0 ? [{ credito_id: c.credito.id, monto: v }] : [];
      });
    }
    setGuardando(true);
    try {
      // El GPS nunca bloquea: si no responde pronto, se guarda sin ubicación.
      const ubicacion = await obtenerUbicacion(1500);
      const r = await registrarCobro(entorno, {
        cliente_id: fila.cliente.id,
        credito_id: credito.id,
        partes: abonos
          ? cruzarPartes(
              abonos.map((a) => ({ creditoId: a.credito_id, monto: a.monto })),
              partes,
            ).map(({ creditoId, ...p }) => ({ ...p, credito_id: creditoId }))
          : partes,
        saldos: varios
          ? Object.fromEntries(fila.creditos.map((c) => [c.credito.id, c.saldo]))
          : undefined,
        ubicacion,
        saldoCredito,
      });
      onRegistrado?.();
      // Con señal sale ya. El supervisor no puede anular lo enviado: conserva el margen del minuto.
      if (contexto?.rol !== 'supervisor') void sync.enviarYa().catch(() => undefined);
      setResultado({
        grupo: r.grupo_pago_id,
        total: monto,
        saldoNuevo: Math.max(0, saldoCredito - monto),
        creadoIso: r.pagos[0]?.client_created_at ?? new Date().toISOString(),
        partes,
        reparto:
          abonos && abonos.length > 1
            ? abonos.map((a) => ({
                etiqueta: etiquetas.get(a.credito_id) ?? 'crédito',
                monto: a.monto,
              }))
            : undefined,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'No pudimos guardar el cobro. Inténtalo de nuevo.',
      );
    } finally {
      setGuardando(false);
    }
  }

  if (verQr) return <PantallaQr config={config} onCerrar={() => setVerQr(false)} />;

  if (resultado) {
    return (
      <Hoja titulo="Cobro registrado" onCerrar={onCerrar}>
        <Exito
          resultado={resultado}
          nombre={nombre}
          telefono={fila.cliente.telefono}
          negocio={contexto?.org_nombre ?? org?.nombre ?? 'Tu negocio'}
          zona={org?.zona_horaria}
          ventanaMin={ventanaAnulacionMin(config)}
          esSupervisor={contexto?.rol === 'supervisor'}
          onListo={onCerrar}
          onDeshacer={async (motivo) => {
            await sync.sinEnviar(() => deshacerCobro(entorno, api, resultado.grupo, motivo));
            // Lo anulado en el servidor vuelve al saldo con la siguiente descarga: se pide ya.
            void sync.descargarFresca();
          }}
          db={db}
        />
      </Hoja>
    );
  }

  if (editando) {
    const valor = buffer ? aEntero(buffer) : null;
    const anterior =
      editando === 'total'
        ? monto
        : editando === 'credito'
          ? (reparto[creditoEditado] ?? 0)
          : efectivo;
    return (
      <Hoja
        titulo={
          editando === 'total'
            ? 'Monto del cobro'
            : editando === 'credito'
              ? `Abono al ${etiquetas.get(creditoEditado) ?? 'crédito'}`
              : 'Parte en efectivo'
        }
        onCerrar={onCerrar}
      >
        <p className="cobro__monto cobro__monto--edicion" aria-live="polite">
          {valor !== null ? pesosTxt(valor) : pesosTxt(anterior)}
        </p>
        <p className="pagina__apoyo">
          {valor === null ? 'Escribe el nuevo monto con el teclado.' : 'Toca Listo para guardar.'}
        </p>
        <TecladoNumerico
          onDigito={(d) => setBuffer((b) => (b.length < 10 ? b + d : b).replace(/^0+/, ''))}
          onBorrar={() => setBuffer((b) => b.slice(0, -1))}
          extra={{
            texto: '000',
            onPulsar: () => setBuffer((b) => (b && b.length < 8 ? `${b}000` : b)),
          }}
          onEnter={() => cerrarTeclado(true)}
        />
        <div className="hoja__acciones">
          <Boton onClick={() => cerrarTeclado(true)}>Listo</Boton>
          <Boton variante="secundario" onClick={() => cerrarTeclado(false)}>
            Cancelar
          </Boton>
        </div>
      </Hoja>
    );
  }

  return (
    <Hoja titulo={`Cobrar a ${nombre}`} onCerrar={onCerrar}>
      {voz ? (
        <ResumenVoz
          partes={[
            nombre,
            pesosTxt(monto),
            metodo === 'digital'
              ? banco && banco !== 'Otro'
                ? banco
                : 'Digital'
              : metodo === 'mixto'
                ? 'Mixto'
                : 'Efectivo',
          ]}
          avisos={[
            ...(monto > saldoCredito
              ? [`El valor pasa lo que debe: ${pesosTxt(saldoCredito)}. Corrígelo.`]
              : []),
            ...alertas,
          ]}
        />
      ) : null}
      {alertas.length > 0 ? (
        <Casilla checked={entendido} onChange={(e) => setEntendido(e.target.checked)}>
          Ya lo revisé: registrar este cobro
        </Casilla>
      ) : null}
      <div className="cobro__resumen">
        {voz ? null : (
          <p className="cobro__monto" data-testid="monto-cobro">
            {pesosTxt(monto)}
          </p>
        )}
        <Boton variante="fantasma" icono="pen" onClick={() => abrirTeclado('total')}>
          Editar monto
        </Boton>
      </div>
      <p className="pagina__apoyo">
        {varios
          ? `Tiene ${fila.creditos.length} créditos. `
          : fila.cuotaACobrar
            ? `Cuota ${fila.cuotaACobrar.numero}, vence el ${fechaCorta(fila.cuotaACobrar.vencimiento)}. `
            : ''}
        Debe en total {pesosTxt(saldoCredito)}.
      </p>

      {varios ? (
        <RepartoCreditos
          creditos={fila.creditos}
          etiquetas={etiquetas}
          reparto={reparto}
          onCambiar={(id) => {
            setCreditoEditado(id);
            abrirTeclado('credito');
          }}
          onSolo={(id) => {
            const saldo = fila.creditos.find((c) => c.credito.id === id)?.saldo ?? 0;
            fijarReparto({ [id]: Math.min(monto || saldo, saldo) });
          }}
        />
      ) : null}

      <div className="cobro__metodos" role="group" aria-label="Cómo pagó">
        {(
          [
            ['efectivo', 'Efectivo', 'money'],
            ['digital', 'Digital', 'devices'],
            ['mixto', 'Mixto', 'scale'],
          ] as const
        ).map(([m, texto, icono]) => (
          <button
            key={m}
            type="button"
            className={`cobro__metodo ${metodo === m ? 'cobro__metodo--activo' : ''}`}
            aria-pressed={metodo === m}
            onClick={() => elegirMetodo(m)}
          >
            <Icono id={icono} />
            <span>{texto}</span>
          </button>
        ))}
      </div>

      {metodo === 'mixto' ? (
        <div className="cobro__mixto">
          <p>
            Efectivo <strong className="cifra">{pesosTxt(efectivo)}</strong>
          </p>
          <p>
            Digital <strong className="cifra">{pesosTxt(Math.max(0, monto - efectivo))}</strong>
          </p>
          <Boton variante="secundario" onClick={() => abrirTeclado('efectivo')}>
            Cambiar el efectivo
          </Boton>
        </div>
      ) : null}

      {requiereDigital ? (
        <div className="cobro__digital">
          <fieldset className="opciones">
            <legend className="campo__etiqueta">¿A qué cuenta entró el dinero?</legend>
            {(
              [
                [
                  'negocio',
                  'Cuenta del negocio',
                  'El dinero llegó directo a la cuenta o al QR del negocio.',
                ],
                [
                  'cobrador',
                  'Mi cuenta personal',
                  'Lo recibiste en tu cuenta. Quedará anotado para que se lo entregues al negocio.',
                ],
              ] as const
            ).map(([valor, titulo, ayuda]) => (
              <label key={valor} className={`opcion ${cuenta === valor ? 'opcion--activa' : ''}`}>
                <input
                  type="radio"
                  name="cuenta"
                  value={valor}
                  checked={cuenta === valor}
                  onChange={() => setCuenta(valor)}
                />
                <span className="opcion__titulo">{titulo}</span>
                <span className="opcion__ayuda">{ayuda}</span>
              </label>
            ))}
          </fieldset>
          <div className="campo">
            <label className="campo__etiqueta" htmlFor="cobro-banco">
              Banco o billetera
            </label>
            <select
              id="cobro-banco"
              className="campo__entrada"
              value={banco}
              onChange={(e) => setBanco(e.target.value)}
            >
              <option value="">Elige uno</option>
              {bancos.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
              <option value="Otro">Otro</option>
            </select>
          </div>
          {banco === 'Otro' ? (
            <CampoTexto
              etiqueta="¿Cuál banco o billetera?"
              value={bancoOtro}
              onChange={(e) => setBancoOtro(e.target.value)}
            />
          ) : null}
          <CampoTexto
            etiqueta="Referencia del pago"
            ayuda="Está en el comprobante del cliente. Es obligatoria."
            value={referencia}
            onChange={(e) => setReferencia(e.target.value)}
            autoCapitalize="characters"
            autoComplete="off"
          />
          <div className="campo">
            <label className="campo__etiqueta" htmlFor="cobro-foto">
              Foto del comprobante ({fotoObligatoria ? 'obligatoria' : 'opcional'})
            </label>
            <input
              id="cobro-foto"
              type="file"
              accept="image/*"
              capture="environment"
              className="campo__entrada campo__archivo"
              onChange={(e) => void alElegirFoto(e.target.files?.[0])}
            />
            {avisoFoto ? (
              <p className="campo__ayuda" role="status">
                {avisoFoto}
              </p>
            ) : null}
          </div>
          <Boton variante="secundario" icono="qr" onClick={() => setVerQr(true)}>
            Mostrar QR del negocio
          </Boton>
        </div>
      ) : null}

      {error ? (
        <p className="campo__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="hoja__acciones hoja__acciones--fija">
        <Boton
          onClick={() => void confirmar()}
          disabled={!metodo || monto <= 0}
          cargando={guardando}
        >
          Confirmar
        </Boton>
        <Boton variante="fantasma" onClick={onCerrar}>
          Cancelar
        </Boton>
      </div>
      {requiereDigital ? (
        <p className="pagina__apoyo">
          Parte digital: {pesosTxt(Math.max(0, parteDigital))}. Quedará “Por verificar” hasta que tu
          supervisor la confirme.
        </p>
      ) : null}
    </Hoja>
  );
}

function Exito({
  resultado,
  nombre,
  telefono,
  negocio,
  zona,
  ventanaMin,
  esSupervisor,
  onListo,
  onDeshacer,
  db,
}: {
  resultado: Resultado;
  nombre: string;
  telefono: string | null;
  negocio: string;
  zona?: string;
  ventanaMin: number;
  esSupervisor: boolean;
  onListo(): void;
  onDeshacer(motivo: string): Promise<void>;
  db: ReturnType<typeof useApp>['db'];
}) {
  const ahora = useAhora(2000);
  const [pidiendoMotivo, setPidiendoMotivo] = useState(false);
  const [motivo, setMotivo] = useState<string>(MOTIVOS_ANULACION[0]);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const pagos = useLiveQuery(
    () => db.pagos.where('grupo_pago_id').equals(resultado.grupo).toArray(),
    [resultado.grupo],
  ) as PagoLocal[] | undefined;

  // El generador de PDF y los datos quedan listos antes del toque de "Compartir".
  const { pdf } = useModuloPdf();
  const recibo = useLiveQuery(() => cargarRecibo(db, resultado.grupo), [db, resultado.grupo]);
  const texto = textoComprobante({
    numero: numeroComprobante(resultado.grupo),
    negocio,
    cliente: nombre,
    fecha: resultado.creadoIso,
    zonaHoraria: zona,
    partes: resultado.partes,
    reparto: resultado.reparto,
    saldoNuevo: resultado.saldoNuevo,
  });
  const hayDigital = resultado.partes.some((p) => p.metodo === 'digital');
  const subido = (pagos ?? []).length > 0 && (pagos ?? []).every((p) => p.estado === 'subido');
  const enLinea = useEnLinea();
  const estadoSync = useEstadoSync();
  const reconectar = useReconectar();
  const espera = reconectar
    ? 'Se enviará cuando vuelvas a conectar tu cuenta.'
    : !enLinea || estadoSync === 'error' || estadoSync === 'sin_conexion'
      ? 'Se enviará cuando haya señal.'
      : esSupervisor
        ? 'Se envía solo en un momento.'
        : 'Enviando…';
  const rechazado = (pagos ?? []).find((p) => p.estado === 'rechazado');
  const primero = pagos?.[0];
  const puedeDeshacer =
    primero !== undefined &&
    !primero.anulado_en &&
    // El servidor no deja que un supervisor anule lo que ya se envió.
    !(esSupervisor && (pagos ?? []).some((p) => p.estado === 'subido')) &&
    dentroDeVentana(primero, ventanaMin, ahora);

  async function deshacer() {
    if (subido && !pidiendoMotivo) {
      setPidiendoMotivo(true);
      return;
    }
    setOcupado(true);
    setError(null);
    try {
      await onDeshacer(subido ? motivo : 'Deshecho por el cobrador');
      onListo();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos deshacer el cobro.');
      setOcupado(false);
    }
  }

  return (
    <div className="exito">
      <span className="exito__icono">
        <Icono id="check" tamano={32} />
      </span>
      <p className="cobro__monto">{pesosTxt(resultado.total)}</p>
      <p>
        Nuevo saldo de {nombre}:{' '}
        <strong className="cifra" data-testid="saldo-nuevo">
          {pesosTxt(resultado.saldoNuevo)}
        </strong>
      </p>
      {resultado.reparto ? (
        <ul className="ficha__lista" data-testid="reparto-hecho">
          {resultado.reparto.map((r) => (
            <li key={r.etiqueta} className="ficha__fila">
              <span>Abono al {r.etiqueta}</span>
              <span className="cifra">{pesosTxt(r.monto)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="pagina__apoyo" role="status">
        {rechazado
          ? `No se pudo guardar en el servidor: ${rechazado.mensaje ?? 'rechazado'}.`
          : subido
            ? 'Enviado al servidor.'
            : `Guardado en este teléfono. ${espera}`}
        {hayDigital && !rechazado ? ' La parte digital queda “Por verificar”.' : ''}
      </p>
      {rechazado ? (
        <p className="banner" role="alert">
          <Icono id="alert" />
          <span>
            {rechazado.mensaje === 'Referencia ya registrada'
              ? 'Referencia ya registrada. Revisa el comprobante del cliente.'
              : rechazado.mensaje}
          </span>
        </p>
      ) : null}
      {pidiendoMotivo ? (
        <div className="campo">
          <label className="campo__etiqueta" htmlFor="motivo-deshacer">
            ¿Por qué deshaces el cobro?
          </label>
          <select
            id="motivo-deshacer"
            className="campo__entrada"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
          >
            {MOTIVOS_ANULACION.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </div>
      ) : null}
      {error ? (
        <p className="campo__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="hoja__acciones">
        <a
          className="boton boton--primario"
          href={enlaceWhatsApp(telefono, texto)}
          target="_blank"
          rel="noopener"
        >
          <Icono id="whatsapp" />
          <span>Enviar comprobante por WhatsApp</span>
        </a>
        {recibo === null ? null : (
          <AccionesPdf
            generar={pdf && recibo ? () => pdf.pdfRecibo(recibo.pdf) : null}
            nombre={recibo?.nombreArchivo ?? 'comprobante.pdf'}
            texto="comprobante"
          />
        )}
        {puedeDeshacer ? (
          <Boton variante="secundario" onClick={() => void deshacer()} cargando={ocupado}>
            {pidiendoMotivo ? 'Confirmar y deshacer' : 'Deshacer'}
          </Boton>
        ) : null}
        <Boton variante="fantasma" onClick={onListo}>
          Listo
        </Boton>
      </div>
      {puedeDeshacer ? (
        <p className="pagina__apoyo">Puedes deshacer este cobro durante {ventanaMin} minutos.</p>
      ) : null}
    </div>
  );
}
