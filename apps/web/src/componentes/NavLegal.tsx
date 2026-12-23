/** Enlaces legales de las pantallas sin sesión. */
export function NavLegal() {
  return (
    <nav className="legales" aria-label="Documentos legales">
      <ul className="legales__lista">
        <li>
          <a href="/terminos/">Términos</a>
        </li>
        <li>
          <a href="/politica-de-datos/">Privacidad y datos</a>
        </li>
        <li>
          <a href="/aviso-legal/">Aviso legal</a>
        </li>
      </ul>
    </nav>
  );
}
