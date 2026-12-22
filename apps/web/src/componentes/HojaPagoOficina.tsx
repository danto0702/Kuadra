import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { repartirCobro, uuidv7 } from '@kuadra/dominio';
import { useApp, useConfig } from '../app/contexto';
import { ErrorApi } from '../datos/api';
import { aEntero, pesosTxt } from '../datos/formato';
import { etiquetasCreditos } from '../datos/ruta';
import type { FilaRuta } from '../datos/ruta';
import { RepartoCreditos } from './RepartoCreditos';
import type { MetodoPago } from '../datos/tipos';
import { Boton, CampoTexto, Hoja } from '../ui';

const BANCOS_DEFECTO = ['Nequi', 'Daviplata', 'Bancolombia', 'Bre-B'];

/** Pago que llegó a la oficina (WhatsApp, banco o mostrador). Necesita conexión. */
export function HojaPagoOficina({ fila, onCerrar }: { fila: FilaRuta; onCerrar(): void }) {
  const { api, sync, contexto } = useApp();
  const config = useConfig();
  // Un id por hoja: si se reintenta tras perder la respuesta, no se duplica el pago.
  const [id] = useState(() => uuidv7());
  const [grupo] = useState(() => uuidv7());
  // Con varios créditos: un id por crédito (estable en los reintentos) y lo que ya entró.
  const ids = useRef(new Map<string, string>());
  const [hechos, setHechos] = useState<string[]>([]);
  const [manual, setManual] = useState<Record<string, number> | null>(null);
  const varios = fila.creditos.length > 1;
  // Se fijan al abrir: registrar una parte cambia la fila.
  const [creditos] = useState(() => fila.creditos);
  const [etiquetas] = useState(() => etiquetasCreditos(creditos.map((c) => c.credito)));
  const [metodo, setMetodo] = useState<MetodoPago>('digital');
  const [monto, setMonto] = useState('');
  const [banco, setBanco] = useState('');
  const [referencia, setReferencia] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const bancos = config.bancos?.length ? config.bancos : BANCOS_DEFECTO;
  const nombre = fila.cliente.apodo || fila.cliente.nombre;

  const reparto: Record<string, number> =
    manual ??
    Object.fromEntries(
      repartirCobro(
        creditos.map((c) => ({ creditoId: c.credito.id, cuotas: c.cuotas })),
        Math.min(
          aEntero(monto),
          creditos.reduce((s, c) => s + c.saldo, 0),
        ),
      ).reparto.map((r) => [r.creditoId, r.monto]),
    );

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const valor = aEntero(monto);
    if (!fila.credito || !contexto) return;
    if (valor <= 0) return setError('Escribe el monto recibido.');
    if (!hechos.length && valor > fila.saldoTotal) {
      return setError('El monto supera lo que debe el cliente.');
    }
    if (metodo === 'digital' && (!banco || !referencia.trim())) {
      return setError('Elige el banco y escribe la referencia.');
    }
    setError(null);
    setGuardando(true);
    const partes = varios
      ? creditos.flatMap((c) => {
          const v = reparto[c.credito.id] ?? 0;
          return v > 0 ? [{ credito: c.credito.id, monto: v }] : [];
        })
      : [{ credito: fila.credito.id, monto: valor }];
    const listos = [...hechos];
    try {
      for (const parte of partes) {
        if (listos.includes(parte.credito)) continue;
        if (varios && !ids.current.has(parte.credito)) ids.current.set(parte.credito, uuidv7());
        await api.rpc('registrar_pago_oficina', {
          p: {
            id: varios ? ids.current.get(parte.credito) : id,
            org_id: contexto.org_id,
            credito_id: parte.credito,
            metodo,
            monto: parte.monto,
            banco: metodo === 'digital' ? banco : null,
            referencia: metodo === 'digital' ? referencia.trim() : null,
            ...(partes.length > 1 ? { grupo_pago_id: grupo } : {}),
          },
        });
        listos.push(parte.credito);
      }
      await sync.refrescar();
      onCerrar();
    } catch (err) {
      if (listos.length > 0) {
        // Lo ya registrado no se repite: el reintento solo manda lo que falta.
        setHechos(listos);
        setManual(reparto);
        void sync.refrescar();
        setError(
          `Entró el abono a ${listos.length} de ${partes.length} créditos. No cierres: toca "Registrar pago" para enviar lo que falta.`,
        );
      } else if (err instanceof ErrorApi && err.codigo === '23505')
        setError('Referencia ya registrada.');
      else if (err instanceof ErrorApi && err.transitorio) {
        setError('No hay conexión con el servidor. Inténtalo de nuevo.');
      } else setError(err instanceof Error ? err.message : 'No pudimos registrar el pago.');
      setGuardando(false);
    }
  }

  return (
    <Hoja titulo={`Pago de oficina: ${nombre}`} onCerrar={onCerrar}>
      <p className="pagina__apoyo">
        Debe {pesosTxt(fila.saldoTotal)}. El cobrador lo verá como cobrado.
      </p>
      <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
        <fieldset className="opciones opciones--fila">
          <legend className="campo__etiqueta">¿Cómo pagó?</legend>
          {(
            [
              ['digital', 'Transferencia'],
              ['efectivo', 'Efectivo en oficina'],
            ] as const
          ).map(([v, texto]) => (
            <label key={v} className={`opcion ${metodo === v ? 'opcion--activa' : ''}`}>
              <input
                type="radio"
                name="metodo-oficina"
                checked={metodo === v}
                onChange={() => setMetodo(v)}
              />
              <span>{texto}</span>
            </label>
          ))}
        </fieldset>
        <CampoTexto
          etiqueta="Monto recibido"
          inputMode="numeric"
          value={monto}
          disabled={hechos.length > 0}
          onChange={(e) => {
            setManual(null);
            setMonto(e.target.value.replace(/\D/g, ''));
          }}
          autoComplete="off"
        />
        {varios ? (
          <RepartoCreditos
            creditos={creditos}
            etiquetas={etiquetas}
            reparto={reparto}
            bloqueado={hechos.length > 0}
            onEscribir={(credito, v) => {
              const nuevo = { ...reparto, [credito]: v };
              setManual(nuevo);
              setMonto(String(Object.values(nuevo).reduce((a, b) => a + b, 0) || ''));
            }}
          />
        ) : null}
        {metodo === 'digital' ? (
          <>
            <div className="campo">
              <label className="campo__etiqueta" htmlFor="oficina-banco">
                Banco o billetera
              </label>
              <select
                id="oficina-banco"
                className="campo__entrada"
                value={banco}
                onChange={(e) => setBanco(e.target.value)}
              >
                <option value="">Elige uno</option>
                {bancos.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </div>
            <CampoTexto
              etiqueta="Referencia del pago"
              ayuda="Queda como verificado: confirma antes que ingresó a la cuenta."
              value={referencia}
              onChange={(e) => setReferencia(e.target.value)}
              autoComplete="off"
            />
          </>
        ) : null}
        {error ? (
          <p className="campo__error" role="alert">
            {error}
          </p>
        ) : null}
        <Boton type="submit" cargando={guardando}>
          Registrar pago
        </Boton>
      </form>
    </Hoja>
  );
}
