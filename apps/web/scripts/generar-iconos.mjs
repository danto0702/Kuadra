// Genera los iconos PNG de la PWA a partir de public/flower.svg.
import sharp from 'sharp';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const salida = join(raiz, 'public', 'icons');
await mkdir(salida, { recursive: true });
const flor = await readFile(join(raiz, 'public', 'flower.svg'));

const FONDO_CLARO = '#FFFDF7';
const GRAFITO = '#1F1F1F';

async function icono(nombre, lado, { fondo, relleno }) {
  const interior = Math.round(lado * (1 - relleno * 2));
  const florPng = await sharp(flor, { density: 600 }).resize(interior, interior).png().toBuffer();
  await sharp({ create: { width: lado, height: lado, channels: 4, background: fondo } })
    .composite([{ input: florPng, gravity: 'center' }])
    .png()
    .toFile(join(salida, nombre));
  console.log('icons/' + nombre);
}

await icono('icon-192.png', 192, { fondo: FONDO_CLARO, relleno: 0.1 });
await icono('icon-512.png', 512, { fondo: FONDO_CLARO, relleno: 0.1 });
// Maskable: zona segura = círculo central del 80 %; la flor ocupa ~60 %.
await icono('maskable-512.png', 512, { fondo: GRAFITO, relleno: 0.2 });
await icono('apple-touch-icon.png', 180, { fondo: FONDO_CLARO, relleno: 0.1 });
