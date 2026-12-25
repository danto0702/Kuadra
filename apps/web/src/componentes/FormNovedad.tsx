import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { FormEvent } from 'react';
import { useApp } from '../app/contexto';
import { TIPOS_NOVEDAD, registrarNovedad } from '../datos/operaciones';
import type { TipoNovedad } from '../datos/tipos';
import { obtenerUbicacion } from '../datos/ubicacion';
import { fechaLarga } from '../datos/formato';
import { hoyISO } from '../datos/reloj';
import { ResumenVoz } from './asistente/ResumenVoz';
import { Boton, Casilla, Hoja } from '../ui';

export function HojaNovedad({
  clienteId,
  nombre,
  onCerrar,
  voz,
  onRegistrado,
}: {
  clienteId: string;
  nombre: string;
  onCerrar(): void;
  /** Lo que llegó por el asistente: la hoja abre llena y la persona confirma. */
  voz?: { tipo: TipoNovedad; fecha: string; nota: string };
  onRegistrado?(): void;
}) {
  const { entorno, db } = useApp();
  const [tipo, setTipo] = useState<TipoNovedad>(voz?.tipo ?? 'no_encontrado');
  const [fecha, setFecha] = useState(voz?.fecha ?? '');
  const [nota, setNota] = useState(voz?.nota ?? '');
  const repetida = useLiveQuery(async () => {
    if (!voz) return false;
    const lista = await db.novedades.where('cliente_id').equals(clienteId).toArray();
    return lista.some((n) => n.tipo === tipo && hoyISO(n.creado_ms) === hoyISO(Date.now()));
  }, [db, clienteId, tipo]);
  const [gps, setGps] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setGuardando(true);
    setError(null);
    try {
      const ubicacion = gps ? await obtenerUbicacion(3000) : null;
      await registrarNovedad(entorno, {
        cliente_id: clienteId,
        tipo,
        fecha_promesa: fecha || null,
        nota,
        ubicacion,
      });
      onRegistrado?.();
      onCerrar();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos guardar la novedad.');
      setGuardando(false);
    }
  }

  return (
    <Hoja titulo={`Novedad de ${nombre}`} onCerrar={onCerrar}>
      <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
        {voz ? (
          <ResumenVoz
            partes={[
              nombre,
              TIPOS_NOVEDAD.find(([v]) => v === tipo)?.[1] ?? '',
              tipo === 'promesa_pago' ? (fecha ? fechaLarga(fecha) : 'falta la fecha') : '',
            ]}
            avisos={repetida ? ['Hoy ya guardaste esta misma novedad de este cliente.'] : []}
          />
        ) : null}
        <fieldset className="opciones">
          <legend className="campo__etiqueta">¿Qué pasó?</legend>
          {TIPOS_NOVEDAD.map(([valor, texto]) => (
            <label key={valor} className={`opcion ${tipo === valor ? 'opcion--activa' : ''}`}>
              <input
                type="radio"
                name="tipo-novedad"
                value={valor}
                checked={tipo === valor}
                onChange={() => setTipo(valor)}
              />
              <span>{texto}</span>
            </label>
          ))}
        </fieldset>
        {tipo === 'promesa_pago' ? (
          <div className="campo">
            <label className="campo__etiqueta" htmlFor="fecha-promesa">
              ¿Para qué día prometió pagar?
            </label>
            <input
              id="fecha-promesa"
              type="date"
              className="campo__entrada"
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
            />
          </div>
        ) : null}
        <div className="campo">
          <label className="campo__etiqueta" htmlFor="nota-novedad">
            Nota {tipo === 'otro' ? '' : '(opcional)'}
          </label>
          <textarea
            id="nota-novedad"
            className="campo__entrada campo__area"
            value={nota}
            onChange={(e) => setNota(e.target.value)}
            rows={3}
          />
        </div>
        <Casilla checked={gps} onChange={(e) => setGps(e.target.checked)}>
          Guardar mi ubicación
        </Casilla>
        {error ? (
          <p className="campo__error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="hoja__acciones">
          <Boton type="submit" cargando={guardando}>
            Guardar novedad
          </Boton>
          {voz ? (
            <Boton variante="fantasma" onClick={onCerrar}>
              Cancelar
            </Boton>
          ) : null}
        </div>
      </form>
    </Hoja>
  );
}
