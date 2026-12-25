import { useState } from 'react';
import type { FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/contexto';
import { useRuta } from '../app/useRuta';
import { useSuscripcion } from '../app/useSuscripcion';
import { aEntero, pesosTxt } from '../datos/formato';
import { comprimirFoto } from '../datos/imagen';
import { CATEGORIAS_GASTO, registrarGasto } from '../datos/operaciones';
import { VENTANA_REPETIDO_MS } from '../datos/repetidos';
import { obtenerUbicacion } from '../datos/ubicacion';
import { MONTO_BAJO } from '../datos/voz/interpretar';
import { Boton, CampoTexto, Casilla } from '../ui';
import { ResumenVoz } from './asistente/ResumenVoz';

const NOMBRE_CATEGORIA = new Map<string, string>(CATEGORIAS_GASTO);

/** El mismo formulario en «Gastos» y en la hoja del asistente. */
export function FormGasto({
  voz,
  onRegistrado,
}: {
  /** Lo que llegó por el asistente: el formulario abre lleno y la persona confirma. */
  voz?: { categoria: string; monto: number; nota: string };
  onRegistrado?(): void;
}) {
  const { soloLectura } = useSuscripcion();
  const { entorno, db } = useApp();
  const { caja } = useRuta();
  const [categoria, setCategoria] = useState(voz?.categoria ?? '');
  const [monto, setMonto] = useState(voz ? String(voz.monto) : '');
  const [nota, setNota] = useState(voz?.nota ?? '');
  const [foto, setFoto] = useState<Blob | null>(null);
  const [nombreFoto, setNombreFoto] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [entendido, setEntendido] = useState(false);
  const repetido = useLiveQuery(async () => {
    if (!voz) return false;
    const lista = await db.gastos.toArray();
    return lista.some(
      (g) =>
        g.categoria === categoria &&
        g.monto === aEntero(monto) &&
        Date.now() - g.creado_ms <= VENTANA_REPETIDO_MS,
    );
  }, [db, categoria, monto]);
  const valor = aEntero(monto);
  const alertas = voz
    ? [
        ...(valor > 0 && valor < MONTO_BAJO
          ? [`${pesosTxt(valor)} parece muy poco. Si eran miles, corrígelo.`]
          : []),
        ...(repetido ? ['Hace unos minutos ya guardaste un gasto igual. No lo repitas.'] : []),
      ]
    : [];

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
    if (alertas.length > 0 && !entendido) {
      setError('Revisa los avisos y marca la casilla para guardar.');
      return;
    }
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
      onRegistrado?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos guardar el gasto.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
      {voz ? (
        <ResumenVoz
          partes={[NOMBRE_CATEGORIA.get(categoria) ?? 'Gasto', pesosTxt(aEntero(monto))]}
          avisos={alertas}
        />
      ) : null}
      {alertas.length > 0 ? (
        <Casilla checked={entendido} onChange={(e) => setEntendido(e.target.checked)}>
          Ya lo revisé: guardar este gasto
        </Casilla>
      ) : null}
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
  );
}
