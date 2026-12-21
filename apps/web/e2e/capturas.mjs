import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { abrirDemo, abrirNavegador, entrarConDemo, iniciarServidor, RAIZ_WEB } from './comun.mjs';

// Capturas de la etapa 3 (390x844, escala 1) con datos ficticios de la demostración.
const salida = join(RAIZ_WEB, '..', '..', 'docs', 'capturas');
await mkdir(salida, { recursive: true });
const servidor = await iniciarServidor();
const navegador = await abrirNavegador();
try {
  const contexto = await navegador.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    hasTouch: true,
  });
  const pagina = await abrirDemo(contexto);
  const foto = async (nombre) => {
    await pagina.evaluate(() => document.fonts.ready);
    await pagina.screenshot({ path: join(salida, `etapa3-${nombre}.png`) });
    console.log(`etapa3-${nombre}.png`);
  };

  await foto('login');
  await entrarConDemo(pagina);
  await pagina.getByText(/Cobrado hoy/).waitFor();
  await foto('ruta');

  await pagina
    .getByRole('button', { name: /^Cobrar a/ })
    .first()
    .click();
  const hoja = pagina.getByRole('dialog');
  await hoja.getByRole('button', { name: 'Efectivo', exact: true }).click();
  await foto('hoja-cobro');

  await hoja.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await hoja.getByRole('heading', { name: 'Cobro registrado' }).waitFor();
  await hoja.getByRole('button', { name: 'Deshacer' }).waitFor();
  await foto('exito');
  await hoja.getByRole('button', { name: 'Listo', exact: true }).click();

  await pagina.locator('ul.ruta h2 a').first().click();
  await pagina.getByRole('heading', { level: 2, name: 'Crédito' }).waitFor();
  await foto('ficha');
  await contexto.close();
} finally {
  await navegador.close();
  servidor.kill();
}
