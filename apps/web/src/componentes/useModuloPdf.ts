import { useEffect, useState } from 'react';

type ModuloPdf = typeof import('../datos/pdf');

/**
 * Trae el generador de PDF al abrir la pantalla, no al tocar "Compartir": así el toque del usuario
 * sigue valiendo para el menú de compartir (iOS).
 */
export function useModuloPdf(): { pdf: ModuloPdf | null; fallo: boolean } {
  const [pdf, setPdf] = useState<ModuloPdf | null>(null);
  const [fallo, setFallo] = useState(false);
  useEffect(() => {
    let vivo = true;
    import('../datos/pdf').then(
      (m) => vivo && setPdf(m),
      () => vivo && setFallo(true),
    );
    return () => {
      vivo = false;
    };
  }, []);
  return { pdf, fallo };
}
