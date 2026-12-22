/**
 * El token llega en el fragmento (`#t=…`), que el navegador no envía al servidor. Se lee una vez y
 * se borra de la dirección y del historial. Solo vive en memoria: no se guarda ni se registra.
 */
export function tomarToken(): string | null {
  const fragmento = new URLSearchParams(window.location.hash.slice(1));
  const token = fragmento.get('t');
  if (window.location.hash) {
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + window.location.search,
    );
  }
  return token || null;
}
