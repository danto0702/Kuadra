/** Proporción del dibujo: ancho / alto. */
const PROPORCION = 447 / 190;

/**
 * El logo de Kuadra (`public/logo/`), sin redibujar. `sobre` es el fondo donde va. `completo` añade
 * «de PascaliA» y solo se usa grande (72 px de alto o más), donde se alcanza a leer.
 */
export function Logo({
  sobre,
  alto = 40,
  completo = false,
}: {
  sobre: 'claro' | 'oscuro';
  alto?: number;
  completo?: boolean;
}) {
  return (
    <img
      className="logo"
      src={`/logo/kuadra${completo ? '-completo' : ''}${sobre === 'oscuro' ? '-oscuro' : ''}.svg`}
      alt={completo ? 'Kuadra de PascaliA' : 'Kuadra'}
      width={Math.round(alto * PROPORCION)}
      height={alto}
    />
  );
}
