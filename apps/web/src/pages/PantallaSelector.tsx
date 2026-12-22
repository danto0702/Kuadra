import { useEffect, useState } from 'react';
import { useApp } from '../app/contexto';
import { Boton, Icono, Tarjeta } from '../ui';
import { Marca } from './PantallaAcceso';

/** Si el usuario tiene varias empresas o rutas, elige con cuál trabajar hoy. */
export function PantallaSelector() {
  const { opciones, elegir, entrarSinRuta, recargarOpciones, contexto, volver } = useApp();
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [eligiendo, setEligiendo] = useState<string | null>(null);

  async function cargar() {
    setCargando(true);
    setError(null);
    try {
      await recargarOpciones();
    } catch {
      setError('No pudimos traer tus rutas. Revisa tu conexión y vuelve a intentar.');
    } finally {
      setCargando(false);
    }
  }

  useEffect(() => {
    void cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hay = opciones.some((o) => o.rutas.length > 0 || o.rol === 'admin');

  return (
    <main className="acceso" id="contenido" tabIndex={-1}>
      <div className="acceso__tarjeta acceso__tarjeta--ancha">
        <Marca />
        <h1 className="acceso__titulo">¿Con qué ruta trabajas hoy?</h1>
        {cargando ? <p className="pagina__apoyo">Buscando tus rutas…</p> : null}
        {error ? (
          <p className="campo__error" role="alert">
            {error}
          </p>
        ) : null}
        {!cargando && !error && !hay ? (
          <p className="banner" role="note">
            <Icono id="alert" />
            <span>
              Tu usuario aún no tiene rutas asignadas. Pídele a tu supervisor que te asigne una.
            </span>
          </p>
        ) : null}
        {opciones.map((o) => (
          <Tarjeta key={o.org_id} className="selector__org">
            <h2 className="mas__subtitulo">{o.org_nombre}</h2>
            <ul className="mas__lista">
              {o.rutas.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    className="mas__enlace selector__ruta"
                    disabled={eligiendo !== null}
                    onClick={() => {
                      setEligiendo(r.id);
                      setError(null);
                      void elegir(o, r).catch((err: unknown) => {
                        setError(err instanceof Error ? err.message : 'No pudimos abrir esa ruta.');
                        setEligiendo(null);
                      });
                    }}
                  >
                    <Icono id="route" />
                    <span>{eligiendo === r.id ? 'Descargando…' : r.nombre}</span>
                    <Icono id="arrow" tamano={20} />
                  </button>
                </li>
              ))}
            </ul>
            {o.rutas.length === 0 && o.rol === 'admin' ? (
              <>
                <p className="pagina__apoyo">Esta empresa aún no tiene rutas.</p>
                <Boton onClick={() => void entrarSinRuta(o)}>Configurar empresa</Boton>
              </>
            ) : null}
          </Tarjeta>
        ))}
        <div className="hoja__acciones">
          {error ? (
            <Boton variante="secundario" icono="sync" onClick={() => void cargar()}>
              Reintentar
            </Boton>
          ) : null}
          {contexto ? (
            <Boton variante="fantasma" onClick={volver}>
              Volver
            </Boton>
          ) : null}
        </div>
      </div>
    </main>
  );
}
