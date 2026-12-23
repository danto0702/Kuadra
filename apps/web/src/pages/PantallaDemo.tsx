import { useState } from 'react';
import { mensajeAcceso, useApp } from '../app/contexto';
import { desactivarDemo } from '../app/entorno';
import { DESCRIPCIONES, PERFILES, PERFILES_ELEGIBLES } from '../app/perfiles';
import type { PerfilElegible } from '../app/perfiles';
import { NavLegal } from '../componentes/NavLegal';
import { Boton, Icono } from '../ui';
import './bienvenida.css';

/** Entrada de la demostración: se elige el perfil y se entra, sin usuario ni PIN. */
export function PantallaDemo() {
  const { entrarDemo } = useApp();
  const [entrando, setEntrando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function entrar(perfil: PerfilElegible) {
    if (entrando) return;
    setEntrando(true);
    setError(null);
    try {
      await entrarDemo(perfil);
    } catch (err) {
      setError(mensajeAcceso(err));
      setEntrando(false);
    }
  }

  function salir() {
    desactivarDemo();
    window.location.assign('/');
  }

  return (
    <main className="bienvenida" id="contenido" tabIndex={-1}>
      <div className="bienvenida__marco">
        <header className="bienvenida__portada">
          <div className="marca">
            <img src="/flower.svg" alt="" width={44} height={44} />
            <span className="marca__nombre">Kuadra</span>
          </div>
          <h1 className="bienvenida__titulo">Prueba Kuadra con datos ficticios</h1>
          <p className="bienvenida__frase">
            Toca todo con confianza: nada de lo que hagas aquí es real ni llega a una cuenta de
            Kuadra.
          </p>
          <ul className="bienvenida__puntos">
            <li>
              <Icono id="book" />
              <span>Un tutorial corto te guía en cada perfil.</span>
            </li>
            <li>
              <Icono id="sync" />
              <span>
                Cambia de perfil cuando quieras: lo que registres en uno se ve en los otros, hasta
                que recargues la página.
              </span>
            </li>
          </ul>
        </header>

        <div className="bienvenida__selector">
          <h2 className="bienvenida__pregunta">¿Qué perfil quieres probar?</h2>
          {error ? (
            <p className="campo__error" role="alert">
              {error}
            </p>
          ) : null}
          <ul className="bienvenida__perfiles">
            {PERFILES_ELEGIBLES.map((p) => (
              <li key={p}>
                <button
                  type="button"
                  className="perfil"
                  disabled={entrando}
                  onClick={() => void entrar(p)}
                >
                  <span className="perfil__icono">
                    <Icono id={PERFILES[p].icono} />
                  </span>
                  <span className="perfil__texto">
                    <span className="perfil__nombre">{PERFILES[p].nombre}</span>
                    <span className="perfil__descripcion">{DESCRIPCIONES[p]}</span>
                  </span>
                  <Icono id="arrow" tamano={20} />
                </button>
              </li>
            ))}
          </ul>
          <div className="perfil__acciones">
            <a className="boton boton--primario" href="/planes">
              Ver planes y pedir la prueba
            </a>
            <Boton variante="secundario" onClick={salir}>
              Salir de la demostración
            </Boton>
          </div>
          <footer className="bienvenida__pie">
            <NavLegal />
          </footer>
        </div>
      </div>
    </main>
  );
}
