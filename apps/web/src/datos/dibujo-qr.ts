/** Dibujo del QR en trozo aparte (`dibujo-qr`): va en el precache para mostrarse sin señal. */
import { encode } from 'uqr';
import { bytesQr } from './qrPago';

/** Zona de silencio, en módulos. */
export const MARGEN_QR = 4;

/** Un solo `path` con los módulos negros; `lado` incluye la zona de silencio. */
export function trazoQr(texto: string): { lado: number; d: string } {
  const { size, data } = encode(Array.from(bytesQr(texto)), { ecc: 'M', border: MARGEN_QR });
  let d = '';
  data.forEach((fila, y) => {
    for (let x = 0; x < fila.length; x += 1) {
      if (!fila[x]) continue;
      let ancho = 1;
      while (fila[x + ancho]) ancho += 1;
      d += `M${x} ${y}h${ancho}v1h-${ancho}z`;
      x += ancho - 1;
    }
  });
  return { lado: size, d };
}
