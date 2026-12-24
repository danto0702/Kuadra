import { useState } from 'react';
import type { FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/contexto';
import { useRuta } from '../app/useRuta';
import { aEntero, pesosTxt } from '../datos/formato';
import { comprimirFoto } from '../datos/imagen';
import {
  CATEGORIAS_GASTO,
  MENSAJE_CAJA_CERRADA,
  MENSAJE_PRECIERRE,
  registrarGasto,
} from '../datos/operaciones';
import { obtenerUbicacion } from '../datos/ubicacion';
import { Boton, CampoTexto, Icono, Tarjeta } from '../ui';
import { useSuscripcion } from '../app/useSuscripcion';

const NOMBRE_CATEGORIA = new Map<string, string>(CATEGORIAS_GASTO);

export function PaginaGastos() {
  const { soloLectura } = useSuscripcion();
  const { entorno, db } = useApp();
  const { caja, cargando } = useRuta();
  const gastos = useLiveQuery(() => db.gastos.orderBy('id').reverse().toArray(), [db]);
  const [categoria, setCategoria] = useState('');
  const [monto, setMonto] = useState('');
  const [nota, setNota] = useState('');
  const [foto, setFoto] = useState<Blob | null>(null);
  const [nombreFoto, setNombreFoto] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function alElegirFoto(archivo: File | undefined) {
    setFoto(null);
    setNombreFoto('');
    if (!archivo) return;
    const comprimida = await comprimirFoto(archivo);
    if (!comprimida) {
      setAviso('No pudimos preparar la foto. Puedes guardar el gasto sin ella.');
      return;
    }
    setAviso(null);
    setFoto(comprimida);
    setNombreFoto(`Foto lista (${Math.round(comprimida.size / 1024)} KB)`);
  }

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setGuardando(true);
    try {
      const ubicacion = await obtenerUbicacion(1500);
      await registrarGasto(entorno, { categoria, monto: aEntero(monto), nota, foto, ubicacion });
      setCategoria('');
      setMonto('');
      setNota('');
      setFoto(null);
      setNombreFoto('');
      setAviso('Gasto guardado. Se enviará cuando haya señal.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos guardar el gasto.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <>
      <h1 className="pagina__titulo">Gastos</h1>
      {!cargando && !caja ? (
        <p className="banner" role="alert">
          <Icono id="alert" />
          <span>{MENSAJE_CAJA_CERRADA}</span>
        </p>
      ) : null}
      {caja?.estado === 'precerrada' ? (
        <p className="banner" role="status">
          <Icono id="lock" />
          <span>{MENSAJE_PRECIERRE}</span>
        </p>
      ) : null}
      <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
        <fieldset className="opciones opciones--fila" data-tour="gasto-formulario">
          <legend className="campo__etiqueta">Categoría</legend>
          {CATEGORIAS_GASTO.map(([valor, texto]) => (
            <label key={valor} className={`opcion ${categoria === valor ? 'opcion--activa' : ''}`}>
              <input
                type="radio"
                name="categoria"
                value={valor}
                checked={categoria === valor}
                onChange={() => setCategoria(valor)}
              />
              <span>{texto}</span>
            </label>
          ))}
        </fieldset>
        <CampoTexto
          etiqueta="Monto en pesos"
          inputMode="numeric"
          value={monto}
          onChange={(e) => setMonto(e.target.value.replace(/\D/g, ''))}
          autoComplete="off"
        />
        <CampoTexto
          etiqueta="Nota (opcional)"
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          autoComplete="off"
        />
        <div className="campo">
          <label className="campo__etiqueta" htmlFor="foto-gasto">
            Foto del recibo (opcional)
          </label>
          <input
            id="foto-gasto"
            type="file"
            accept="image/*"
            capture="environment"
            className="campo__entrada campo__archivo"
            onChange={(e) => void alElegirFoto(e.target.files?.[0])}
          />
          {nombreFoto ? (
            <p className="campo__ayuda">{nombreFoto}. Se enviará cuando haya señal.</p>
          ) : null}
        </div>
        {error ? (
          <p className="campo__error" role="alert">
            {error}
          </p>
        ) : null}
        {aviso ? (
          <p className="pagina__apoyo" role="status">
            {aviso}
          </p>
        ) : null}
        <Boton
          data-tour="gasto-guardar"
          type="submit"
          cargando={guardando}
          disabled={soloLectura || !caja || caja.estado === 'precerrada'}
        >
          Guardar gasto
        </Boton>
      </form>

      <Tarjeta className="ficha__bloque" aria-labelledby="gastos-lista" data-tour="gasto-lista">
        <h2 id="gastos-lista" className="mas__subtitulo">
          Gastos de este teléfono
        </h2>
        {(gastos ?? []).length === 0 ? (
          <p className="pagina__apoyo">Aún no has registrado gastos.</p>
        ) : (
          <ul className="ficha__lista">
            {(gastos ?? []).map((g) => (
              <li key={g.id} className="ficha__fila">
                <span>
                  {NOMBRE_CATEGORIA.get(g.categoria) ?? g.categoria}
                  {g.nota ? ` — ${g.nota}` : ''}
                  {g.foto_recibo_path ? ' · con foto' : ''}
                </span>
                <span className="cifra">{pesosTxt(g.monto)}</span>
                <span className="ficha__estado">
                  {g.estado === 'subido'
                    ? 'Enviado'
                    : g.estado === 'rechazado'
                      ? `Rechazado: ${g.mensaje ?? ''}`
                      : 'Sin enviar'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Tarjeta>
    </>
  );
}
