let ultimoMs = -1;
let contador = 0;

/**
 * UUID v7 (RFC 9562): 48 bits de marca de tiempo en ms, versión 7, variante 10,
 * y 12 bits de contador (rand_a) que garantizan orden dentro del mismo milisegundo.
 */
export function uuidv7(ahora: number = Date.now()): string {
  let ms = Math.max(ahora, ultimoMs);
  const azar = new Uint8Array(10);
  crypto.getRandomValues(azar);

  if (ms === ultimoMs) {
    contador += 1;
    if (contador > 0xfff) {
      // Desborda el contador: avanzar un milisegundo lógico.
      ms += 1;
      contador = 0;
    }
  } else {
    // Inicio aleatorio bajo (11 bits) para dejar espacio al incremento.
    contador = ((azar[0] ?? 0) << 3) & 0x7ff;
  }
  ultimoMs = ms;

  const b = new Uint8Array(16);
  // 48 bits de tiempo (big endian) sin operaciones de 32 bits sobre el valor completo.
  const alto = Math.floor(ms / 0x1_0000_0000);
  const bajo = ms >>> 0;
  b[0] = (alto >>> 8) & 0xff;
  b[1] = alto & 0xff;
  b[2] = (bajo >>> 24) & 0xff;
  b[3] = (bajo >>> 16) & 0xff;
  b[4] = (bajo >>> 8) & 0xff;
  b[5] = bajo & 0xff;
  b[6] = 0x70 | ((contador >>> 8) & 0x0f);
  b[7] = contador & 0xff;
  b[8] = 0x80 | ((azar[1] ?? 0) & 0x3f);
  for (let i = 9; i < 16; i += 1) b[i] = azar[i - 7] ?? 0;

  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
