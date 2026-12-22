/** Entrega de archivos generados en el teléfono: compartir con el menú del sistema o descargar. */

export function descargar(blob: Blob, nombre: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export type ResultadoEntrega = 'compartido' | 'descargado' | 'cancelado';

/**
 * Debe llamarse directamente desde el toque (sin esperas antes): iOS solo deja compartir durante
 * el gesto. Cerrar el menú de compartir no es un error.
 */
export async function compartirPdf(blob: Blob, nombre: string): Promise<ResultadoEntrega> {
  const archivo = new File([blob], nombre, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [archivo] })) {
    try {
      await navigator.share({ files: [archivo], title: nombre });
      return 'compartido';
    } catch (err) {
      if ((err as { name?: string } | null)?.name === 'AbortError') return 'cancelado';
    }
  }
  descargar(blob, nombre);
  return 'descargado';
}
