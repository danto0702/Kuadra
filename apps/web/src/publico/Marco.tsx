import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { CONTACTO, enlaceWhatsApp } from './config';

const DOCUMENTOS = [
  ['/politica-de-datos/', 'Privacidad y datos'],
  ['/terminos/', 'Términos y condiciones'],
  ['/reembolsos/', 'Reembolsos'],
  ['/politica-de-cookies/', 'Cookies'],
  ['/eliminar-mis-datos/', 'Eliminar mis datos'],
  ['/aviso-legal/', 'Aviso legal y créditos'],
] as const;

/** Título, descripción y `noindex` propios de cada página pública. */
function useMetadatos(titulo: string, descripcion: string, noIndexar: boolean) {
  useEffect(() => {
    document.title = titulo;
    const meta = (nombre: string) => {
      let m = document.head.querySelector<HTMLMetaElement>(`meta[name="${nombre}"]`);
      if (!m) {
        m = document.createElement('meta');
        m.name = nombre;
        document.head.appendChild(m);
      }
      return m;
    };
    meta('description').content = descripcion;
    if (noIndexar) meta('robots').content = 'noindex, nofollow';
  }, [titulo, descripcion, noIndexar]);
}

export function Marco({
  titulo,
  descripcion,
  noIndexar = false,
  acciones,
  children,
}: {
  titulo: string;
  descripcion: string;
  noIndexar?: boolean;
  acciones?: ReactNode;
  children: ReactNode;
}) {
  useMetadatos(titulo, descripcion, noIndexar);
  return (
    <div className="pub">
      <a className="saltar" href="#contenido">
        Saltar al contenido
      </a>
      <header className="pub-cabeza">
        <div className="pub-ancho pub-cabeza__fila">
          <a className="pub-marca" href="/planes">
            <img src="/flower.svg" alt="" width={32} height={32} />
            <span>
              Kuadra <small>de PascalIA</small>
            </span>
          </a>
          <nav className="pub-cabeza__nav" aria-label="Kuadra">
            {acciones}
            <a className="pub-enlace" href="/?correo=1">
              Entrar
            </a>
          </nav>
        </div>
      </header>
      <main id="contenido" tabIndex={-1}>
        {children}
      </main>
      <footer className="pub-pie">
        <div className="pub-ancho">
          <nav aria-label="Documentos legales">
            <ul>
              {DOCUMENTOS.map(([href, texto]) => (
                <li key={href}>
                  <a href={href}>{texto}</a>
                </li>
              ))}
              <li>
                <button type="button" data-pl-cookies>
                  Configurar cookies
                </button>
              </li>
            </ul>
          </nav>
          <p>
            PascalIA · Responsable: Danilo Orlando Torrado Blanco, C.C. 1.090.453.097 · Calle 11 #
            13-55, Ábrego, Norte de Santander, Colombia ·{' '}
            <a href={`mailto:${CONTACTO.correo}`}>{CONTACTO.correo}</a> ·{' '}
            <a href={enlaceWhatsApp(CONTACTO.whatsapp)}>WhatsApp +57 312 388 5012</a>
          </p>
          <p>
            Kuadra es un programa de computador: PascalIA no presta dinero ni cobra deudas. Para
            mayores de 18 años. Precios en pesos colombianos.
          </p>
        </div>
      </footer>
    </div>
  );
}
