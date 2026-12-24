import type { Articulo } from './tipos';

/** El cuerpo de una respuesta: lo usan el chat y el centro de ayuda. */
export function CuerpoArticulo({ articulo }: { articulo: Articulo }) {
  return (
    <>
      {articulo.respuesta.map((p) => (
        <p key={p}>{p}</p>
      ))}
      {articulo.pasos?.length ? (
        <ol className="respuesta__pasos">
          {articulo.pasos.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ol>
      ) : null}
      {articulo.aviso ? (
        <p className="respuesta__aviso">
          <strong>Ojo:</strong> {articulo.aviso}
        </p>
      ) : null}
    </>
  );
}
