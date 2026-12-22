import { useState } from 'react';
import type { FormEvent } from 'react';
import { uuidv7 } from '@kuadra/dominio';
import { useApp, useConfig } from '../app/contexto';
import { ErrorApi } from '../datos/api';
import { aEntero, pesosTxt } from '../datos/formato';
import type { FilaRuta } from '../datos/ruta';
import type { MetodoPago } from '../datos/tipos';
import { Boton, CampoTexto, Hoja } from '../ui';

const BANCOS_DEFECTO = ['Nequi', 'Daviplata', 'Bancolombia', 'Bre-B'];

/** Pago que llegó a la oficina (WhatsApp, banco o mostrador). Necesita conexión. */
export function HojaPagoOficina({ fila, onCerrar }: { fila: FilaRuta; onCerrar(): void }) {
  const { api, sync, contexto } = useApp();
  const config = useConfig();
  // Un id por hoja: si se reintenta tras perder la respuesta, no se duplica el pago.
  const [id] = useState(() => uuidv7());
  const [metodo, setMetodo] = useState<MetodoPago>('digital');
  const [monto, setMonto] = useState('');
  const [banco, setBanco] = useState('');
  const [referencia, setReferencia] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const bancos = config.bancos?.length ? config.bancos : BANCOS_DEFECTO;
  const nombre = fila.cliente.apodo || fila.cliente.nombre;

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const valor = aEntero(monto);
    if (!fila.credito || !contexto) return;
    if (valor <= 0) return setError('Escribe el monto recibido.');
    if (valor > fila.saldoTotal) return setError('El monto supera lo que debe el cliente.');
    if (metodo === 'digital' && (!banco || !referencia.trim())) {
      return setError('Elige el banco y escribe la referencia.');
    }
    setError(null);
    setGuardando(true);
    try {
      await api.rpc('registrar_pago_oficina', {
        p: {
          id,
          org_id: contexto.org_id,
          credito_id: fila.credito.id,
          metodo,
          monto: valor,
          banco: metodo === 'digital' ? banco : null,
          referencia: metodo === 'digital' ? referencia.trim() : null,
        },
      });
      await sync.refrescar();
      onCerrar();
    } catch (err) {
      if (err instanceof ErrorApi && err.codigo === '23505') setError('Referencia ya registrada.');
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
          onChange={(e) => setMonto(e.target.value.replace(/\D/g, ''))}
          autoComplete="off"
        />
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
