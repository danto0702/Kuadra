import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useApp } from '../app/contexto';
import { useEnLinea } from '../app/useEnLinea';
import type { CambiosCliente } from '../datos/admin';
import { mensajeServidor } from '../datos/errores';
import { aEntero, pesosTxt } from '../datos/formato';
import type { ClienteLocal, RutaResumen } from '../datos/tipos';
import { Boton, CampoSelect, CampoTexto, Casilla, Hoja } from '../ui';
import type { CampoTextoProps } from '../ui';
import { AvisoError, SinSenal } from './SinSenal';

export function HojaEditarCliente({
  cliente: c,
  conCredito,
  onCerrar,
  onMovido,
}: {
  cliente: ClienteLocal;
  /** Con crédito activo no se cambia de ruta: el crédito quedaría en la anterior. */
  conCredito: boolean;
  onCerrar(): void;
  onMovido(ruta: string): void;
}) {
  const { api, contexto, sync } = useApp();
  const enLinea = useEnLinea();
  const [rutas, setRutas] = useState<RutaResumen[]>([]);
  const [nombre, setNombre] = useState(c.nombre);
  const [apodo, setApodo] = useState(c.apodo ?? '');
  const [documento, setDocumento] = useState(c.documento ?? '');
  const [telefono, setTelefono] = useState(c.telefono ?? '');
  const [telefono2, setTelefono2] = useState(c.telefono_2 ?? '');
  const [direccion, setDireccion] = useState(c.direccion ?? '');
  const [cupo, setCupo] = useState(c.cupo ? String(c.cupo) : '');
  const [bloqueado, setBloqueado] = useState(c.bloqueado === true);
  const [motivo, setMotivo] = useState(c.motivo_bloqueo ?? '');
  const [rutaId, setRutaId] = useState(c.ruta_id);
  const [errores, setErrores] = useState<{ nombre?: string; motivo?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    void api
      .mis_contextos()
      .then((l) => setRutas(l.find((o) => o.org_id === contexto?.org_id)?.rutas ?? []))
      .catch(() => undefined);
  }, [api, contexto?.org_id]);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const faltan: typeof errores = {};
    if (!nombre.trim()) faltan.nombre = 'Escribe el nombre del cliente.';
    if (bloqueado && !motivo.trim()) faltan.motivo = 'Escribe el motivo del bloqueo.';
    setErrores(faltan);
    if (Object.keys(faltan).length > 0) return;
    const limpio = (v: string) => v.trim() || null;
    const nuevo: CambiosCliente = {
      nombre: nombre.trim(),
      apodo: limpio(apodo),
      documento: limpio(documento),
      telefono: limpio(telefono),
      telefono_2: limpio(telefono2),
      direccion: limpio(direccion),
      cupo: aEntero(cupo),
      bloqueado,
      motivo_bloqueo: bloqueado ? motivo.trim() : null,
      ruta_id: rutaId,
    };
    const actual: CambiosCliente = {
      nombre: c.nombre,
      apodo: c.apodo,
      documento: c.documento,
      telefono: c.telefono,
      telefono_2: c.telefono_2 ?? null,
      direccion: c.direccion,
      cupo: c.cupo ?? 0,
      bloqueado: c.bloqueado === true,
      motivo_bloqueo: c.motivo_bloqueo ?? null,
      ruta_id: c.ruta_id,
    };
    // Solo se envía lo que cambió.
    const cambios = Object.fromEntries(
      Object.entries(nuevo).filter(([k, v]) => actual[k as keyof CambiosCliente] !== v),
    ) as CambiosCliente;
    if (Object.keys(cambios).length === 0) {
      onCerrar();
      return;
    }
    setGuardando(true);
    setError(null);
    try {
      await api.admin.actualizarCliente(c.id, cambios);
      await sync.descargarFresca();
      if (cambios.ruta_id) {
        onMovido(rutas.find((r) => r.id === cambios.ruta_id)?.nombre ?? 'otra ruta');
      } else onCerrar();
    } catch (err) {
      setError(mensajeServidor(err, 'No pudimos guardar los cambios.'));
      setGuardando(false);
    }
  }

  const campo = (
    etiqueta: string,
    valor: string,
    poner: (v: string) => void,
    extra: Partial<CampoTextoProps> = {},
  ) => (
    <CampoTexto
      etiqueta={etiqueta}
      value={valor}
      autoComplete="off"
      onChange={(e) => poner(e.target.value)}
      {...extra}
    />
  );

  return (
    <Hoja titulo="Editar cliente" onCerrar={onCerrar}>
      {!enLinea ? <SinSenal para="editar clientes" /> : null}
      <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
        {campo('Nombre completo', nombre, setNombre, { error: errores.nombre })}
        {campo('Nombre del negocio o apodo', apodo, setApodo)}
        {campo('Documento', documento, setDocumento, { inputMode: 'numeric' })}
        {campo('Teléfono', telefono, setTelefono, { inputMode: 'tel' })}
        {campo('Otro teléfono', telefono2, setTelefono2, { inputMode: 'tel' })}
        {campo('Dirección', direccion, setDireccion)}
        {campo('Cupo de crédito', cupo, (v) => setCupo(v.replace(/\D/g, '')), {
          inputMode: 'numeric',
          ayuda: cupo ? pesosTxt(aEntero(cupo)) : 'Vacío: sin cupo definido.',
        })}
        <Casilla checked={bloqueado} onChange={(e) => setBloqueado(e.target.checked)}>
          Bloquear cliente (no se le presta)
        </Casilla>
        {bloqueado
          ? campo('Motivo del bloqueo', motivo, setMotivo, { error: errores.motivo })
          : null}
        <CampoSelect
          etiqueta="Ruta"
          ayuda={
            conCredito
              ? 'Tiene un crédito activo: cuando termine de pagarlo podrás pasarlo de ruta.'
              : undefined
          }
          disabled={conCredito}
          value={rutaId}
          onChange={(e) => setRutaId(e.target.value)}
        >
          {rutas.some((r) => r.id === c.ruta_id) ? null : (
            <option value={c.ruta_id}>{contexto?.ruta_nombre}</option>
          )}
          {rutas.map((r) => (
            <option key={r.id} value={r.id}>
              {r.nombre}
            </option>
          ))}
        </CampoSelect>
        <AvisoError texto={error} />
        <div className="hoja__acciones">
          <Boton type="submit" cargando={guardando} disabled={!enLinea}>
            Guardar cambios
          </Boton>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
        </div>
      </form>
    </Hoja>
  );
}
