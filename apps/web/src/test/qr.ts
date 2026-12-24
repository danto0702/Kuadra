/** Datos ficticios de QR para las pruebas. */
import { trazoQr } from '../datos/dibujo-qr';
import { crc16 } from '../datos/qrPago';

const campo = (id: string, valor: string) =>
  `${id}${String(Array.from(valor).length).padStart(2, '0')}${valor}`;

/** QR EMVCo válido de un comercio que no existe. */
export function emv({
  nombre = 'NEGOCIO FICTICIO',
  inicio = '11',
  monto = '',
}: { nombre?: string; inicio?: string; monto?: string } = {}): string {
  const cuerpo = [
    campo('00', '01'),
    campo('01', inicio),
    campo('26', campo('00', 'co.ficticio.prueba') + campo('01', '0000000000')),
    campo('52', '0000'),
    campo('53', '170'),
    monto ? campo('54', monto) : '',
    campo('58', 'CO'),
    campo('59', nombre),
    campo('60', 'CIUDAD FICTICIA'),
    '6304',
  ].join('');
  return cuerpo + crc16(cuerpo);
}

/** Pinta el trazo que dibuja la app en píxeles RGBA, como lo vería una cámara. */
export function pixelesQr(texto: string, escala = 4) {
  const { lado, d } = trazoQr(texto);
  const px = lado * escala;
  const data = new Uint8ClampedArray(px * px * 4).fill(255);
  for (const [, x, y, ancho] of d.matchAll(/M(\d+) (\d+)h(\d+)/g)) {
    for (let j = Number(y) * escala; j < (Number(y) + 1) * escala; j += 1) {
      for (let i = Number(x) * escala; i < (Number(x) + Number(ancho)) * escala; i += 1) {
        data.fill(0, (j * px + i) * 4, (j * px + i) * 4 + 3);
      }
    }
  }
  return { data, lado: px };
}
