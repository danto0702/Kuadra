import { useApp } from '../app/contexto';
import { DESCRIPCIONES, PERFILES, PERFILES_ELEGIBLES } from '../app/perfiles';
import type { PerfilElegible } from '../app/perfiles';
import { NavLegal } from '../componentes/NavLegal';
import { Icono } from '../ui';
import './bienvenida.css';

const PUNTOS = [
  ['wifi-off', 'Cobra en la ruta, incluso sin señal.'],
  ['money', 'Caja cuadrada al final del día.'],
  ['dash', 'El dueño ve todo en un solo lugar.'],
] as const;

export function PantallaBienvenida({
  onElegir,
  cuenta,
}: {
  onElegir(perfil: PerfilElegible): void;
  /** Cuenta ya abierta en este dispositivo: se ofrece continuar con ella. */
  cuenta?: { nombre: string; perfil: PerfilElegible | null; onContinuar(): void };
}) {
  const { aviso } = useApp();

  /** `?demo=1` activa la demostración al cargar (ver `esDemo`). */
  function verDemo() {
    window.location.assign('/?demo=1');
  }

  return (
    <main className="bienvenida" id="contenido" tabIndex={-1}>
      <div className="bienvenida__marco">
        <header className="bienvenida__portada">
          <div className="marca">
            <img src="/flower.svg" alt="" width={44} height={44} />
            <span className="marca__nombre">Kuadra</span>
          </div>
          <h1 className="bienvenida__titulo">Cobra en ruta y cuadra la caja</h1>
          <p className="bienvenida__frase">
            Kuadra es para llevar créditos y cobranza en ruta, y funciona sin señal.
          </p>
          <ul className="bienvenida__puntos">
            {PUNTOS.map(([icono, texto]) => (
              <li key={icono}>
                <Icono id={icono} />
                <span>{texto}</span>
              </li>
            ))}
          </ul>
        </header>

        <div className="bienvenida__selector">
          {aviso ? (
            <p className="banner" role="alert">
              <Icono id="alert" />
              <span>{aviso}</span>
            </p>
          ) : null}
          {cuenta ? (
            <button type="button" className="perfil perfil--cuenta" onClick={cuenta.onContinuar}>
              <span className="perfil__icono">
                <Icono id="user" />
              </span>
              <span className="perfil__texto">
                <span className="perfil__nombre">Continuar como {cuenta.nombre}</span>
                <span className="perfil__descripcion">
                  {cuenta.perfil ? `${PERFILES[cuenta.perfil].nombre}. ` : ''}Desbloqueas con tu
                  PIN.
                </span>
              </span>
              <Icono id="arrow" tamano={20} />
            </button>
          ) : null}
          <h2 className="bienvenida__pregunta">¿Cómo vas a usar Kuadra?</h2>
          <ul className="bienvenida__perfiles">
            {PERFILES_ELEGIBLES.map((p) => (
              <li key={p}>
                <button type="button" className="perfil" onClick={() => onElegir(p)}>
                  <span className="perfil__icono">
                    <Icono id={PERFILES[p].icono} />
                  </span>
                  <span className="perfil__texto">
                    <span className="perfil__nombre">{PERFILES[p].nombre}</span>
                    <span className="perfil__descripcion">
                      {DESCRIPCIONES[p]} {PERFILES[p].entrada}
                    </span>
                  </span>
                  <Icono id="arrow" tamano={20} />
                </button>
              </li>
            ))}
            <li className="perfil perfil--sin-cuenta">
              <span className="perfil__icono">
                <Icono id="sparkle" />
              </span>
              <span className="perfil__texto">
                <span className="perfil__nombre">Aún no tengo cuenta</span>
                <span className="perfil__descripcion">
                  Conoce los planes y pide la prueba de 14 días, o mira la demostración con datos
                  ficticios.
                </span>
              </span>
              <span className="perfil__acciones">
                <a className="boton boton--primario" href="/planes">
                  Ver planes y pedir la prueba
                </a>
                <button type="button" className="boton boton--secundario" onClick={verDemo}>
                  Ver la demostración
                </button>
              </span>
            </li>
          </ul>

          <footer className="bienvenida__pie">
            <a className="bienvenida__equipo" href="/plataforma">
              Equipo PascalIA: panel de plataforma
            </a>
            <NavLegal />
          </footer>
        </div>
      </div>
    </main>
  );
}
