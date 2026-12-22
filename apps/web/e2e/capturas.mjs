import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { abrirDemo, abrirNavegador, entrarConDemo, iniciarServidor, RAIZ_WEB } from './comun.mjs';

// Capturas de las etapas 3 y 4 (escala 1) con datos ficticios de la demostración.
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

  // Etapa 4: bandeja de verificación en escritorio, móvil y motivo de rechazo.
  for (const [ancho, alto, nombre] of [
    [1366, 800, 'bandeja-escritorio'],
    [390, 844, 'bandeja-movil'],
  ]) {
    const c = await navegador.newContext({
      viewport: { width: ancho, height: alto },
      deviceScaleFactor: 1,
    });
    const p = await abrirDemo(c);
    await entrarConDemo(p);
    await p.evaluate(() => {
      window.history.pushState({}, '', '/verificacion');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await p.getByRole('img', { name: /Comprobante del pago de/ }).waitFor();
    // El segundo comprobante muestra alertas.
    await p.keyboard.press('j');
    await p.getByRole('list', { name: 'Alertas de riesgo' }).waitFor();
    await p.getByRole('img', { name: /Comprobante del pago de/ }).waitFor();
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: join(salida, `etapa4-${nombre}.png`) });
    console.log(`etapa4-${nombre}.png`);
    if (ancho > 1000) {
      await p.keyboard.press('r');
      await p.getByRole('dialog').waitFor();
      await p.screenshot({ path: join(salida, 'etapa4-rechazo.png') });
      console.log('etapa4-rechazo.png');
    }
    await c.close();
  }
} finally {
  await navegador.close();
  servidor.kill();
}
