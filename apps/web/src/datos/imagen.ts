export const MAX_BYTES_FOTO = 150 * 1024;

/**
 * Reduce una foto a WebP (o JPEG si el navegador no codifica WebP, como iOS) de hasta 150 KB
 * (lado mayor 1280 px, baja calidad y tamaño hasta caber).
 * Devuelve null si el navegador no puede procesar la imagen: la foto es opcional.
 */
export async function comprimirFoto(archivo: Blob): Promise<Blob | null> {
  try {
    const imagen = await createImageBitmap(archivo);
    let lado = 1280;
    let calidad = 0.8;
    for (let intento = 0; intento < 8; intento += 1) {
      const escala = Math.min(1, lado / Math.max(imagen.width, imagen.height));
      const lienzo = document.createElement('canvas');
      lienzo.width = Math.max(1, Math.round(imagen.width * escala));
      lienzo.height = Math.max(1, Math.round(imagen.height * escala));
      lienzo.getContext('2d')?.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
      const codificar = (tipo: string) =>
        new Promise<Blob | null>((r) => lienzo.toBlob(r, tipo, calidad));
      let blob = await codificar('image/webp');
      // Safari devuelve PNG cuando no sabe hacer WebP: el bucket no lo admite.
      if (blob && blob.type !== 'image/webp') blob = await codificar('image/jpeg');
      if (!blob) return null;
      if (blob.size <= MAX_BYTES_FOTO) return blob;
      calidad = Math.max(0.4, calidad - 0.1);
      if (calidad <= 0.5) lado = Math.round(lado * 0.8);
    }
    return null;
  } catch {
    return null;
  }
}

/** Contenido de una foto como bytes y tipo: así se guarda (cifrada) en la base local. */
export async function leerFoto(foto: Blob): Promise<{ datos: Uint8Array; tipo: string }> {
  // Una base vieja podría traer algo que no sea un Blob: se envuelve en lugar de fallar.
  const b = foto instanceof Object ? foto : new Blob([foto]);
  const contenido =
    typeof b.arrayBuffer === 'function'
      ? await b.arrayBuffer()
      : await new Promise<ArrayBuffer>((resolve, reject) => {
          const lector = new FileReader();
          lector.onload = () => resolve(lector.result as ArrayBuffer);
          lector.onerror = () => reject(lector.error);
          lector.readAsArrayBuffer(b);
        });
  return { datos: new Uint8Array(contenido), tipo: b.type ?? '' };
}
