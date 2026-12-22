import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { uuidv7 } from '@kuadra/dominio';
import { useApp } from '../../app/contexto';
import { aEntero, pesosTxt } from '../../datos/formato';
import type { CuentaCobrador } from '../../datos/tipos';
import { Boton, CampoTexto, Hoja, Tarjeta } from '../../ui';
import { MovimientosCuenta, Saldo, mensajeError } from './comunes';
import { useSuscripcion } from '../../app/useSuscripcion';

type OrigenManual = 'abono_cobrador' | 'condonacion' | 'cargo_manual';

/** Cuenta de cada cobrador: faltantes, reintegros, abonos y cargos manuales. */
export function Cuentas({ version }: { version: number }) {
  const { soloLectura } = useSuscripcion();
  const { api, contexto } = useApp();
  const [cuentas, setCuentas] = useState<CuentaCobrador[] | null>(null);
  const [abonar, setAbonar] = useState<CuentaCobrador | null>(null);

  const cargar = useCallback(async () => {
    try {
      setCuentas(
        (await api.rpc('cuentas_cobradores', { p_org_id: contexto?.org_id })) as CuentaCobrador[],
      );
    } catch {
      setCuentas(null);
    }
  }, [api, contexto]);

  useEffect(() => {
    void cargar();
  }, [cargar, version]);

  if (!cuentas) return null;
  return (
    <Tarjeta className="ficha__bloque" aria-labelledby="cuentas-titulo">
      <h2 id="cuentas-titulo" className="mas__subtitulo">
        Cuenta de los cobradores
      </h2>
      {cuentas.length === 0 ? (
        <p className="pagina__apoyo">No hay cargos ni abonos.</p>
      ) : (
        cuentas.map((c) => (
          <div key={c.cobrador_id} className="cuenta">
            <div className="cuenta__cabeza">
              <h3 className="cuenta__nombre">{c.nombre}</h3>
              <Saldo valor={c.saldo} />
              {contexto?.rol === 'admin' ? (
                <Boton variante="secundario" disabled={soloLectura} onClick={() => setAbonar(c)}>
                  Registrar movimiento
                </Boton>
              ) : null}
            </div>
            <details>
              <summary className="cuenta__resumen">Ver movimientos de {c.nombre}</summary>
              <MovimientosCuenta cuenta={c} />
            </details>
          </div>
        ))
      )}
      {abonar ? (
        <HojaAbono
          cuenta={abonar}
          onCerrar={() => setAbonar(null)}
          onGuardado={() => {
            setAbonar(null);
            void cargar();
          }}
        />
      ) : null}
    </Tarjeta>
  );
}

function HojaAbono({
  cuenta,
  onCerrar,
  onGuardado,
}: {
  cuenta: CuentaCobrador;
  onCerrar(): void;
  onGuardado(): void;
}) {
  const { api, contexto } = useApp();
  // Un solo id por hoja: reintentar no duplica el abono.
  const [id] = useState(() => uuidv7());
  const [origen, setOrigen] = useState<OrigenManual>(
    cuenta.saldo > 0 ? 'abono_cobrador' : 'cargo_manual',
  );
  const [monto, setMonto] = useState('');
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const v = aEntero(monto);
    if (v <= 0) return setError('Escribe el valor.');
    if (!motivo.trim()) return setError('El motivo es obligatorio.');
    setError(null);
    try {
      await api.rpc('registrar_abono_cobrador', {
        p: {
          id,
          org_id: contexto?.org_id,
          cobrador_id: cuenta.cobrador_id,
          origen,
          monto: v,
          motivo: motivo.trim(),
        },
      });
      onGuardado();
    } catch (err) {
      setError(mensajeError(err, 'No pudimos guardar.'));
    }
  }

  return (
    <Hoja titulo={`Cuenta de ${cuenta.nombre}`} onCerrar={onCerrar}>
      <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
        <fieldset className="opciones">
          <legend className="campo__etiqueta">Tipo</legend>
          {(
            [
              ['abono_cobrador', 'Abono recibido'],
              ['condonacion', 'Condonación'],
              ['cargo_manual', 'Cargo (o pago de saldo a su favor)'],
            ] as const
          ).map(([valor, texto]) => (
            <label key={valor} className={`opcion ${origen === valor ? 'opcion--activa' : ''}`}>
              <input
                type="radio"
                name="origen"
                checked={origen === valor}
                onChange={() => setOrigen(valor)}
              />
              <span>{texto}</span>
            </label>
          ))}
        </fieldset>
        <CampoTexto
          etiqueta="Valor en pesos"
          inputMode="numeric"
          autoComplete="off"
          value={monto}
          onChange={(e) => setMonto(e.target.value.replace(/\D/g, ''))}
          ayuda={monto ? pesosTxt(aEntero(monto)) : undefined}
        />
        <CampoTexto
          etiqueta="Motivo"
          autoComplete="off"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
        />
        {error ? (
          <p className="campo__error" role="alert">
            {error}
          </p>
        ) : null}
        <Boton type="submit">Guardar</Boton>
      </form>
    </Hoja>
  );
}
