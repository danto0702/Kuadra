import assert from 'node:assert/strict';
import { abrirNavegador, iniciarServidor, URL_BASE } from './comun.mjs';

const servidor = await iniciarServidor();
const navegador = await abrirNavegador();
let fallo = false;

try {
  const contexto = await navegador.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    hasTouch: true,
  });
  const pagina = await contexto.newPage();
  await pagina.goto(URL_BASE);

  // Idioma del documento
  assert.equal(await pagina.getAttribute('html', 'lang'), 'es-CO');
  console.log('ok  html lang=es-CO');

  // Lista demo y banner
  await pagina.getByText('Datos de demostración ficticios').waitFor();
  const filas = await pagina.locator('ul.ruta > li').count();
  assert.equal(filas, 5);
  console.log('ok  banner ficticio y 5 clientes demo');

  // Objetivos táctiles de la navegación >= 48 px de alto (390x844)
  const enlaces = pagina.getByRole('navigation', { name: 'Principal' }).getByRole('link');
  const total = await enlaces.count();
  assert.equal(total, 4);
  for (let i = 0; i < total; i += 1) {
    const caja = await enlaces.nth(i).boundingBox();
    const nombre = await enlaces.nth(i).innerText();
    assert.ok(caja && caja.height >= 48, `"${nombre}" mide ${caja?.height}px de alto`);
    assert.ok(caja.width >= 48, `"${nombre}" mide ${caja.width}px de ancho`);
  }
  console.log('ok  4 destinos de navegación >= 48 px (390x844)');

  // Botón "Cobrar" y botones de la ruta también >= 48 px
  const cobrar = pagina.getByRole('button', { name: /^Cobrar a/ });
  assert.equal(await cobrar.count(), 5);
  for (let i = 0; i < 5; i += 1) {
    const caja = await cobrar.nth(i).boundingBox();
    assert.ok(caja && caja.height >= 48, `Cobrar #${i} mide ${caja?.height}px`);
    assert.equal(await cobrar.nth(i).isDisabled(), true);
  }
  console.log('ok  5 botones Cobrar deshabilitados y >= 48 px');

  // Navegar a Caja
  await pagina.getByRole('link', { name: 'Caja' }).click();
  await pagina.getByRole('heading', { level: 1, name: 'Caja' }).waitFor();
  assert.equal(new URL(pagina.url()).pathname, '/caja');
  assert.equal(
    await pagina.getByRole('link', { name: 'Caja' }).getAttribute('aria-current'),
    'page',
  );
  await pagina.getByText('Disponible en la etapa 5').waitFor();
  console.log('ok  navegación a Caja con aria-current');

  // Sin desbordamiento horizontal en móvil
  const desborda = await pagina.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  assert.equal(desborda, false);
  console.log('ok  sin desbordamiento horizontal');

  // Escritorio: barra lateral con 8 destinos
  await pagina.setViewportSize({ width: 1366, height: 800 });
  const lateral = pagina.getByRole('navigation', { name: 'Principal' }).getByRole('link');
  await lateral.nth(7).waitFor(); // espera a que React cambie de barra inferior a lateral
  assert.equal(await lateral.count(), 8);
  for (let i = 0; i < 8; i += 1) {
    const caja = await lateral.nth(i).boundingBox();
    assert.ok(caja && caja.height >= 48);
  }
  console.log('ok  escritorio: 8 destinos en barra lateral >= 48 px');

  // Manifiesto instalable
  const manifiesto = await (await fetch(`${URL_BASE}/manifest.webmanifest`)).json();
  assert.equal(manifiesto.name, 'Kuadra de PascalIA');
  assert.equal(manifiesto.lang, 'es-CO');
  assert.ok(manifiesto.icons.some((i) => i.purpose === 'maskable'));
  console.log('ok  manifiesto de la PWA');
} catch (e) {
  fallo = true;
  console.error('FALLO:', e.message);
} finally {
  await navegador.close();
  servidor.kill();
}
process.exit(fallo ? 1 : 0);
