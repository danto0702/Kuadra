import { useState } from 'react';
import type { FormEvent } from 'react';
import { useApp } from '../../app/contexto';
import {
  formEmpresa,
  fusionarEmpresa,
  listaBancos,
  minutosVisitaValidos,
} from '../../datos/empresa';
import type { FormEmpresa } from '../../datos/empresa';
import { mensajeServidor } from '../../datos/errores';
import { aEntero, pesosTxt } from '../../datos/formato';
import { useConfiguracion } from '../../pages/PaginaConfiguracion';
import { Boton, CampoTexto, Casilla, Tarjeta } from '../../ui';
import { AvisoError } from '../SinSenal';

export function SeccionEmpresa() {
  const { datos, recargar, enLinea } = useConfiguracion();
  const { api, contexto } = useApp();
  const [inicial, setInicial] = useState(() => formEmpresa(datos.org.nombre, datos.org.config));
  const [form, setForm] = useState(inicial);
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const poner = (c: Partial<FormEmpresa>) => {
    setAviso(null);
    setForm((f) => ({ ...f, ...c }));
  };

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const faltan: Record<string, string> = {};
    if (!form.nombre.trim()) faltan.nombre = 'Escribe el nombre de la empresa.';
    if (!/^\d{1,4}$/.test(form.minutos)) faltan.minutos = 'Escribe los minutos (0 a 9999).';
    if (!minutosVisitaValidos(form.minutosVisita)) {
      faltan.minutosVisita = 'Escribe de 1 a 240 minutos, o déjalo vacío.';
    }
    if (listaBancos(form.bancos).length === 0) faltan.bancos = 'Deja al menos un banco.';
    setErrores(faltan);
    if (Object.keys(faltan).length > 0) return;
    setGuardando(true);
    setError(null);
    try {
      // Se vuelve a leer justo antes de guardar para no pisar otra edición.
      const orgId = contexto!.org_id;
      const fresca = (await api.admin.leer(orgId)).org;
      const nueva = fusionarEmpresa(inicial, form, fresca);
      await api.admin.actualizarOrg(orgId, nueva);
      const guardado = formEmpresa(nueva.nombre, nueva.config);
      setInicial(guardado);
      setForm(guardado);
      await recargar();
      setAviso('Reglas guardadas.');
    } catch (err) {
      setError(mensajeServidor(err, 'No pudimos guardar las reglas.'));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Tarjeta>
      <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
        <CampoTexto
          etiqueta="Nombre de la empresa"
          value={form.nombre}
          error={errores.nombre}
          onChange={(e) => poner({ nombre: e.target.value })}
        />
        <CampoTexto
          etiqueta="Minutos para deshacer un cobro"
          inputMode="numeric"
          value={form.minutos}
          error={errores.minutos}
          onChange={(e) => poner({ minutos: e.target.value.replace(/\D/g, '') })}
        />
        <CampoTexto
          etiqueta="Tope de gasto diario (opcional)"
          ayuda={
            form.topeGasto
              ? `${pesosTxt(aEntero(form.topeGasto))}. Un tope propio de la persona manda sobre este.`
              : 'Sin tope.'
          }
          inputMode="numeric"
          value={form.topeGasto}
          onChange={(e) => poner({ topeGasto: e.target.value.replace(/\D/g, '') })}
        />
        <CampoTexto
          etiqueta="Minutos por visita (opcional)"
          ayuda="Con esta meta el cobrador ve en «Ruta» cuánto tiempo le falta. Cada ruta puede tener la suya, en «Rutas»."
          inputMode="numeric"
          value={form.minutosVisita}
          error={errores.minutosVisita}
          onChange={(e) => poner({ minutosVisita: e.target.value.replace(/\D/g, '') })}
        />
        <Casilla
          checked={form.arqueoCiego}
          onChange={(e) => poner({ arqueoCiego: e.target.checked })}
        >
          Arqueo ciego: el cobrador declara su efectivo sin ver el esperado
        </Casilla>
        <Casilla
          checked={form.fotoObligatoria}
          onChange={(e) => poner({ fotoObligatoria: e.target.checked })}
        >
          Foto del comprobante obligatoria en pagos digitales
        </Casilla>
        <Casilla
          checked={form.cobradorCrea}
          onChange={(e) => poner({ cobradorCrea: e.target.checked })}
        >
          El cobrador puede crear créditos
        </Casilla>
        <div className="campo">
          <label htmlFor="bancos" className="campo__etiqueta">
            Bancos y billeteras (uno por línea)
          </label>
          <textarea
            id="bancos"
            className="campo__entrada config__area"
            rows={5}
            value={form.bancos}
            aria-invalid={errores.bancos ? true : undefined}
            aria-describedby={errores.bancos ? 'bancos-error' : undefined}
            onChange={(e) => poner({ bancos: e.target.value })}
          />
          {errores.bancos ? (
            <p id="bancos-error" className="campo__error">
              {errores.bancos}
            </p>
          ) : null}
        </div>
        <AvisoError texto={error} />
        {aviso ? (
          <p className="banner" role="status">
            <span>{aviso}</span>
          </p>
        ) : null}
        <Boton type="submit" cargando={guardando} disabled={!enLinea}>
          Guardar reglas
        </Boton>
      </form>
    </Tarjeta>
  );
}
