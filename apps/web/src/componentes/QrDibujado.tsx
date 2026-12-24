import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

interface Dibujo {
  texto: string;
  trazo: { lado: number; d: string } | null;
}

/** QR dibujado en el teléfono: negro sobre blanco con su zona de silencio, en cualquier tema. */
export function QrDibujado({ texto, respaldo }: { texto: string; respaldo?: ReactNode }) {
  const [dibujo, setDibujo] = useState<Dibujo | null>(null);
  useEffect(() => {
    let vivo = true;
    void import('../datos/dibujo-qr')
      .then((m) => m.trazoQr(texto))
      .catch(() => null)
      .then((trazo) => {
        if (vivo) setDibujo({ texto, trazo });
      });
    return () => {
      vivo = false;
    };
  }, [texto]);

  if (dibujo?.texto !== texto) return <p role="status">Dibujando el QR…</p>;
  if (!dibujo.trazo) {
    return (
      respaldo ?? (
        <p className="campo__error" role="alert">
          No pudimos dibujar el QR.
        </p>
      )
    );
  }
  const { lado, d } = dibujo.trazo;
  return (
    <svg
      className="qr__imagen"
      viewBox={`0 0 ${lado} ${lado}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="Código QR para pagar al negocio"
    >
      <rect width={lado} height={lado} fill="#ffffff" />
      <path d={d} />
    </svg>
  );
}
