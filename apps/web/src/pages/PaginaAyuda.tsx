import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApp } from '../app/contexto';
import { buscar, visiblesPara } from '../ayuda/buscar';
import { useAyuda, useContenido } from '../ayuda/contexto';
import { CuerpoArticulo } from '../ayuda/RespuestaArticulo';
import type { Articulo, RolAyuda, Tema } from '../ayuda/tipos';
import { Boton, Icono, Tarjeta } from '../ui';
import '../ayuda/respuesta.css';
import './ayuda.css';

const TEMAS: Record<Tema, string> = {
  empezar: 'Para empezar',
  cobros: 'Cobros',
  clientes: 'Clientes',
  creditos: 'Créditos',
  caja: 'Caja',
  gastos: 'Gastos',
  verificacion: 'Verificación',
  reportes: 'Reportes',
  equipo: 'Equipo',
  configuracion: 'Configuración',
  'sin-senal': 'Sin señal',
  seguridad: 'Seguridad',
  plan: 'Tu plan',
  soporte: 'Soporte',
};

export function PaginaAyuda() {
  const { contexto } = useApp();
  const rol = contexto?.rol ?? null;
  const { abrirBot, iniciarGuia, vistas } = useAyuda();
  const { contenido, error, reintentar } = useContenido();
  const [parametros] = useSearchParams();
  const elegido = parametros.get('a');
  const [texto, setTexto] = useState('');

  const visibles = useMemo(
    () => (contenido ? visiblesPara(contenido.articulos, rol) : []),
    [contenido, rol],
  );
  const guias = (contenido?.guias ?? []).filter((g) => g.roles.includes(rol as RolAyuda));
  const hechas = guias.filter((g) => vistas.has(g.id)).length;

  const consulta = texto.trim();
  const encontrados =
    contenido && consulta
      ? buscar(consulta, { rol, articulos: contenido.articulos })
          .filter((r) => r.puntaje >= 0.3)
          .slice(0, 8)
          .map((r) => r.articulo)
      : null;

  useEffect(() => {
    if (!elegido || !contenido) return;
    const d = document.getElementById(`a-${elegido}`);
    if (!(d instanceof HTMLDetailsElement)) return;
    d.open = true;
    d.scrollIntoView?.({ block: 'center' });
    d.querySelector('summary')?.focus({ preventScroll: true });
  }, [elegido, contenido]);

  const pregunta = (a: Articulo) => (
    <details key={a.id} id={`a-${a.id}`} className="ayuda__pregunta">
      <summary>{a.pregunta}</summary>
      <div className="ayuda__respuesta">
        <CuerpoArticulo articulo={a} />
        {a.ir ? (
          <Link className="boton boton--secundario" to={a.ir.ruta}>
            {a.ir.texto}
          </Link>
        ) : null}
        {a.guia && guias.some((g) => g.id === a.guia) ? (
          <Boton icono="book" onClick={() => iniciarGuia(a.guia!)}>
            Muéstrame cómo
          </Boton>
        ) : null}
      </div>
    </details>
  );

  const grupos = (Object.keys(TEMAS) as Tema[])
    .map((tema) => ({ tema, lista: visibles.filter((a) => a.tema === tema) }))
    .filter((g) => g.lista.length > 0);

  return (
    <>
      <h1 className="pagina__titulo">Ayuda</h1>
      <div className="busqueda">
        <label htmlFor="buscar-ayuda" className="campo__etiqueta">
          Busca tu duda
        </label>
        <input
          id="buscar-ayuda"
          type="search"
          className="campo__entrada"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          autoComplete="off"
          placeholder="Por ejemplo: deshacer un cobro"
        />
      </div>
      <Boton variante="secundario" icono="chat" onClick={abrirBot}>
        Preguntarle a Pascalbot
      </Boton>

      {!contenido ? (
        <div role="status">
          {error ? (
            <>
              <p>No pudimos cargar la ayuda.</p>
              <Boton variante="secundario" icono="sync" onClick={reintentar}>
                Reintentar
              </Boton>
            </>
          ) : (
            <p className="pagina__apoyo">Cargando la ayuda…</p>
          )}
        </div>
      ) : encontrados ? (
        <Tarjeta className="mas__bloque" aria-labelledby="ayuda-resultados">
          <h2 id="ayuda-resultados" className="mas__subtitulo">
            Resultados
          </h2>
          {encontrados.length ? (
            <div>{encontrados.map(pregunta)}</div>
          ) : (
            <p role="status">
              No encontré eso. Prueba con otras palabras o pregúntale a Pascalbot.
            </p>
          )}
        </Tarjeta>
      ) : (
        <>
          {guias.length ? (
            <Tarjeta className="mas__bloque" aria-labelledby="ayuda-guias">
              <h2 id="ayuda-guias" className="mas__subtitulo">
                Aprende paso a paso
              </h2>
              <p className="pagina__apoyo">
                {hechas} de {guias.length} vistas
              </p>
              <progress
                className="ayuda__progreso"
                max={guias.length}
                value={hechas}
                aria-label="Guías vistas"
              />
              <ul className="mas__lista">
                {guias.map((g) => (
                  <li key={g.id}>
                    <button
                      type="button"
                      className="ayuda__guia"
                      data-guia={g.id}
                      onClick={() => iniciarGuia(g.id)}
                    >
                      <Icono id={g.icono} />
                      <span>
                        <strong>{g.titulo}</strong>
                        <small>{g.resumen}</small>
                      </span>
                      {vistas.has(g.id) ? (
                        <span className="ayuda__vista">
                          <Icono id="check" tamano={20} />
                          Vista
                        </span>
                      ) : (
                        <Icono id="arrow" tamano={20} />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </Tarjeta>
          ) : null}
          {grupos.map(({ tema, lista }) => (
            <Tarjeta key={tema} className="mas__bloque" aria-labelledby={`tema-${tema}`}>
              <h2 id={`tema-${tema}`} className="mas__subtitulo">
                {TEMAS[tema]}
              </h2>
              <div>{lista.map(pregunta)}</div>
            </Tarjeta>
          ))}
        </>
      )}
    </>
  );
}
