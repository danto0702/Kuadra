import { useState } from 'react';
import { compartirPdf, descargar } from '../datos/entrega';
import { Boton } from '../ui';

/** Compartir o descargar un PDF. `generar` es síncrono para no perder el gesto del usuario. */
export function AccionesPdf({
  generar,
  nombre,
  texto,
}: {
  generar: (() => Blob) | null;
  nombre: string;
  /** Qué se comparte, p. ej. "comprobante". */
  texto: string;
}) {
  const [aviso, setAviso] = useState('');
  async function compartir() {
    if (!generar) return;
    setAviso('');
    try {
      const r = await compartirPdf(generar(), nombre);
      if (r === 'descargado') setAviso(`Se descargó ${nombre}.`);
    } catch {
      setAviso('No pudimos crear el PDF. Inténtalo de nuevo.');
    }
  }
  return (
    <>
      <Boton icono="doc" disabled={!generar} onClick={() => void compartir()}>
        Compartir {texto} (PDF)
      </Boton>
      <Boton
        variante="secundario"
        disabled={!generar}
        onClick={() => {
          if (!generar) return;
          descargar(generar(), nombre);
          setAviso(`Se descargó ${nombre}.`);
        }}
      >
        Descargar {texto}
      </Boton>
      <p className="campo__ayuda" role="status">
        {aviso}
      </p>
    </>
  );
}
