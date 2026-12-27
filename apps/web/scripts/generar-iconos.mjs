// Genera los iconos PNG de la PWA a partir de public/logo/.
import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const publica = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
await mkdir(join(publica, 'icons'), { recursive: true });

async function icono(nombre, lado, origen) {
  await sharp(join(publica, 'logo', origen), { density: 300 })
    .resize(lado, lado)
    .png()
    .toFile(join(publica, 'icons', nombre));
  console.log('icons/' + nombre);
}

await icono('kuadra-192.png', 192, 'icono.svg');
await icono('kuadra-512.png', 512, 'icono.svg');
// Sin esquinas: el teléfono las recorta. El círculo cabe en la zona segura (80 % central).
await icono('kuadra-maskable-512.png', 512, 'icono-lleno.svg');
await icono('kuadra-apple-touch.png', 180, 'icono-lleno.svg');
