import { FRECUENCIAS, MODALIDADES } from '../datos/plantillas';
import type { ErroresCondiciones, FormCondiciones } from '../datos/plantillas';
import { CampoSelect, CampoTexto, Casilla, Icono } from '../ui';

/** Aviso informativo: la tasa la decide (y responde por ella) el negocio. No bloquea nada. */
export function AvisoTasas() {
  return (
    <p className="nota" role="note">
      <Icono id="scale" />
      <span>
        En Colombia la ley pone un tope a los intereses. Revisar que tus tasas lo cumplan es
        responsabilidad de tu negocio.
      </span>
    </p>
  );
}

export function CamposCondiciones({
  form,
  errores,
  onCambio,
}: {
  form: FormCondiciones;
  errores: ErroresCondiciones;
  onCambio(f: FormCondiciones): void;
}) {
  const poner = (cambios: Partial<FormCondiciones>) => onCambio({ ...form, ...cambios });
  const porPeriodo = form.modalidad === 'saldo_insoluto' || form.modalidad === 'cuota_fija';
  return (
    <>
      <CampoSelect
        etiqueta="Modalidad"
        ayuda={MODALIDADES.find(([v]) => v === form.modalidad)![2]}
        value={form.modalidad}
        onChange={(e) => poner({ modalidad: e.target.value as FormCondiciones['modalidad'] })}
      >
        {MODALIDADES.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </CampoSelect>
      <CampoSelect
        etiqueta="Frecuencia de pago"
        value={form.frecuencia}
        onChange={(e) => poner({ frecuencia: e.target.value as FormCondiciones['frecuencia'] })}
      >
        {FRECUENCIAS.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </CampoSelect>
      {form.frecuencia === 'cada_k_dias' ? (
        <CampoTexto
          etiqueta="Cada cuántos días"
          inputMode="numeric"
          autoComplete="off"
          value={form.cadaK}
          error={errores.cadaK}
          onChange={(e) => poner({ cadaK: e.target.value })}
        />
      ) : null}
      <CampoTexto
        etiqueta="Número de cuotas"
        inputMode="numeric"
        autoComplete="off"
        value={form.cuotas}
        error={errores.cuotas}
        onChange={(e) => poner({ cuotas: e.target.value })}
      />
      <CampoTexto
        etiqueta={porPeriodo ? 'Tasa por periodo (%)' : 'Tasa total del crédito (%)'}
        inputMode="decimal"
        autoComplete="off"
        value={form.tasa}
        error={errores.tasa}
        onChange={(e) => poner({ tasa: e.target.value })}
      />
      <AvisoTasas />
      <CampoTexto
        etiqueta="Días de gracia"
        inputMode="numeric"
        autoComplete="off"
        value={form.gracia}
        error={errores.gracia}
        onChange={(e) => poner({ gracia: e.target.value })}
      />
      <Casilla checked={form.mora} onChange={(e) => poner({ mora: e.target.checked })}>
        Pactar interés de mora
      </Casilla>
      {form.mora ? (
        <CampoTexto
          etiqueta="Tasa de mora (%)"
          ayuda="Queda registrada en el crédito. Kuadra no la suma sola al saldo."
          inputMode="decimal"
          autoComplete="off"
          value={form.moraTasa}
          error={errores.moraTasa}
          onChange={(e) => poner({ moraTasa: e.target.value })}
        />
      ) : null}
      <Casilla checked={form.domingos} onChange={(e) => poner({ domingos: e.target.checked })}>
        No cobrar los domingos
      </Casilla>
      <Casilla checked={form.festivos} onChange={(e) => poner({ festivos: e.target.checked })}>
        No cobrar los festivos
      </Casilla>
    </>
  );
}
