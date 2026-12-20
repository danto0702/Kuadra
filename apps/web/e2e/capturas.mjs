import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { abrirNavegador, iniciarServidor, RAIZ_WEB, URL_BASE } from './comun.mjs';

const salida = join(RAIZ_WEB, '..', '..', 'docs', 'capturas');
await mkdir(salida, { recursive: true });
const servidor = await iniciarServidor();
const navegador = await abrirNavegador();
try {
  const tamanos = [
    ['movil', 390, 844],
    ['escritorio', 1366, 800],
  ];
  for (const tema of ['normal', 'sol']) {
    for (const [nombre, ancho, alto] of tamanos) {
      const contexto = await navegador.newContext({
        viewport: { width: ancho, height: alto },
        deviceScaleFactor: 1,
      });
      await contexto.addInitScript((t) => localStorage.setItem('kuadra.tema', t), tema);
      const pagina = await contexto.newPage();
      await pagina.goto(URL_BASE);
      await pagina.getByText('Datos de demostración ficticios').waitFor();
      await pagina.evaluate(() => document.fonts.ready);
      await pagina.screenshot({ path: join(salida, `etapa0-${nombre}-${tema}.png`) });
      console.log(`etapa0-${nombre}-${tema}.png`);
      await contexto.close();
    }
  }
} finally {
  await navegador.close();
  servidor.kill();
}
