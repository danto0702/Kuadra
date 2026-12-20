import { useState } from 'react';
import { NavLink } from 'react-router';
import { Icono, Tarjeta } from '../ui';
import { DESTINOS_SECUNDARIOS } from '../app/destinos';
import { guardarTema, leerTema } from '../app/tema';
import type { Tema } from '../app/tema';
import { useEscritorio } from '../app/useEscritorio';

const LEGALES = [
  { href: 'https://pascalia.lat/terminos/', texto: 'Términos' },
  { href: 'https://pascalia.lat/politica-de-datos/', texto: 'Política de datos' },
  { href: 'https://pascalia.lat/politica-de-cookies/', texto: 'Política de cookies' },
  { href: 'https://pascalia.lat/aviso-legal/', texto: 'Aviso legal' },
];

export function PaginaMas() {
  const [tema, setTema] = useState<Tema>(leerTema);
  const escritorio = useEscritorio();

  function elegir(t: Tema) {
    setTema(t);
    guardarTema(t);
  }

  return (
    <>
      <h1 className="pagina__titulo">Más</h1>

      {escritorio ? null : (
        <Tarjeta aria-labelledby="mas-secciones" className="mas__bloque">
          <h2 id="mas-secciones" className="mas__subtitulo">
            Secciones
          </h2>
          <ul className="mas__lista">
            {DESTINOS_SECUNDARIOS.map((d) => (
              <li key={d.ruta}>
                <NavLink to={d.ruta} className="mas__enlace">
                  <Icono id={d.icono} />
                  <span>{d.etiqueta}</span>
                  <Icono id="arrow" tamano={20} />
                </NavLink>
              </li>
            ))}
          </ul>
        </Tarjeta>
      )}

      <Tarjeta className="mas__bloque">
        <fieldset className="tema">
          <legend className="mas__subtitulo">Tema</legend>
          <p className="pagina__apoyo">
            El modo Sol sube el contraste para leer mejor bajo la luz directa.
          </p>
          <div className="tema__opciones">
            {(
              [
                ['normal', 'Normal'],
                ['sol', 'Sol (alto contraste)'],
              ] as const
            ).map(([valor, texto]) => (
              <label key={valor} className="tema__opcion">
                <input
                  type="radio"
                  name="tema"
                  value={valor}
                  checked={tema === valor}
                  onChange={() => elegir(valor)}
                />
                <span>{texto}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </Tarjeta>

      <footer className="legales">
        <ul className="legales__lista">
          {LEGALES.map((l) => (
            <li key={l.href}>
              <a href={l.href} target="_blank" rel="noopener">
                {l.texto}
              </a>
            </li>
          ))}
        </ul>
      </footer>
    </>
  );
}
