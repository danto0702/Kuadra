// Etapa 6: mapa y orden de ruta. El proveedor de mapas se intercepta: estas pruebas NO
// comprueban el mapa real (teselas de OpenFreeMap), solo la app con un estilo local mínimo.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { abrirDemo, entrarConDemo, RAIZ_WEB, tecleaPin } from './comun.mjs';

const MOVIL = {
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  geolocation: { latitude: 4.6412, longitude: -74.0705 },
  permissions: ['geolocation'],
};
const ESCRITORIO = { viewport: { width: 1366, height: 800 } };
const ESTILO = {
  version: 8,
  sources: {},
  layers: [{ id: 'fondo', type: 'background', paint: { 'background-color': '#e4ecd8' } }],
};
const AVISO = 'Sin mapa de fondo: se muestran tus paradas';

async function captura(pagina, nombre) {
  if (process.env.CAPTURAS !== '1') return;
  await pagina.screenshot({
    path: join(RAIZ_WEB, '..', '..', 'docs', 'capturas', `etapa6-${nombre}.png`),
  });
}

/** Contexto con el proveedor de mapas interceptado (también lo que pida el service worker). */
async function contextoMapa(navegador, opciones, { bloqueado = false } = {}) {
  const contexto = await navegador.newContext(opciones);
  const pedidos = [];
  await contexto.route('https://tiles.openfreemap.org/**', (ruta) => {
    pedidos.push(ruta.request().url());
    return bloqueado
      ? ruta.abort()
      : ruta.fulfill({
          json: ESTILO,
          headers: { 'access-control-allow-origin': '*' },
        });
  });
  return { contexto, pedidos };
}

const irA = (pagina, enlace) =>
  pagina
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('link', { name: enlace, exact: true })
    .click();

const ordenMapa = (pagina) =>
  pagina.locator('.paradas .parada').evaluateAll((l) => l.map((e) => e.dataset.cliente));
const ordenRuta = (pagina, n) =>
  pagina
    .locator('ul.ruta > li .ruta__enlace')
    .evaluateAll(
      (l, max) => l.slice(0, max).map((e) => e.getAttribute('href').split('/').pop()),
      n,
    );
const nombres = (pagina) => pagina.locator('.parada__nombre').allInnerTexts();

async function abrirMapa(pagina) {
  await pagina.getByRole('link', { name: 'Ver mapa' }).click();
  await pagina.locator('.pin-mapa').first().waitFor({ timeout: 20000 });
  await pagina.locator('.parada').first().waitFor();
}

/** Espera a que la lista del mapa quede en el orden pedido. */
async function esperarOrden(pagina, esperado) {
  await pagina.waitForFunction(
    (ids) =>
      [...document.querySelectorAll('.paradas .parada')].map((e) => e.dataset.cliente).join() ===
      ids,
    esperado.join(),
  );
}

export async function e2eMapa(navegador, ok, sinDesbordamiento) {
  const { contexto, pedidos } = await contextoMapa(navegador, MOVIL);
  const m = await abrirDemo(contexto, '&rol=cobrador');
  await entrarConDemo(m);
  assert.equal(await m.getByRole('radio', { name: 'Mi orden' }).count(), 0);
  await abrirMapa(m);
  assert.ok(pedidos.length > 0, 'el estilo no pasó por la interceptación');
  assert.equal(await m.getByText(AVISO).count(), 0);
  await m.getByRole('link', { name: 'OpenStreetMap' }).waitFor();
  const inicial = await ordenMapa(m);
  const conPin = await m.locator('.pin-mapa').count();
  assert.ok(conPin >= 10 && conPin < inicial.length, `${conPin} pines, ${inicial.length} paradas`);
  const caja = await m.locator('.pin-mapa').first().boundingBox();
  assert.ok(caja.width >= 48 && caja.height >= 48, `pin ${caja.width}x${caja.height}`);
  assert.ok(Number(await m.getByTestId('lienzo').getAttribute('data-puntos-linea')) === conPin);
  await m
    .getByText(/en línea recta/)
    .first()
    .waitFor();
  await sinDesbordamiento(m, 'mapa 390');
  await captura(m, 'mapa-movil');
  ok(`mapa: ${inicial.length} paradas, ${conPin} pines >= 48 px, atribución y sin desbordamiento`);

  // ------------------------------------------------ botones subir / bajar
  const [primero] = await nombres(m);
  const bajar = m.getByRole('button', { name: `Bajar ${primero}`, exact: true });
  await bajar.focus();
  await m.keyboard.press('Enter');
  const movido = [inicial[1], inicial[0], ...inicial.slice(2)];
  await esperarOrden(m, movido);
  await m.getByText(`${primero} ahora es la parada 2 de ${inicial.length}.`).waitFor();
  assert.equal(
    await m.evaluate(() => document.activeElement?.getAttribute('aria-label')),
    `Bajar ${primero}`,
  );
  await m.getByRole('link', { name: 'Ver lista de ruta' }).click();
  await m.getByRole('radio', { name: 'Mi orden' }).waitFor();
  assert.deepEqual(await ordenRuta(m, 3), movido.slice(0, 3));
  await m.getByText('Parada 1', { exact: true }).waitFor();
  await sinDesbordamiento(m, 'ruta ordenada 390');
  await captura(m, 'ruta-ordenada');
  await m.getByText('Más mora primero').click();
  await m.getByText('Parada 1', { exact: true }).waitFor({ state: 'detached' });
  assert.deepEqual(await ordenRuta(m, 3), inicial.slice(0, 3));
  await m.getByText('Mi orden').click();
  assert.deepEqual(await ordenRuta(m, 3), movido.slice(0, 3));
  ok('reordenar en el mapa (teclado, foco y anuncio) cambia la lista de Ruta; se puede alternar');

  // ------------------------------------------------ numerar tocando pines
  await abrirMapa(m);
  await m.getByRole('button', { name: 'Numerar en el mapa' }).click();
  // El último pin queda encima de los demás: se puede tocar de verdad.
  const encima = await m.locator('.pin-mapa').last().getAttribute('data-pin');
  await m.locator('.pin-mapa').last().click();
  const otros = (
    await m.locator('.pin-mapa').evaluateAll((l) => l.map((e) => e.dataset.pin))
  ).filter((id) => id !== encima);
  const pulsar = async (id) => {
    await m.locator(`.pin-mapa[data-pin="${id}"]`).focus();
    await m.keyboard.press('Enter');
  };
  await pulsar(otros[4]);
  await pulsar(otros[7]);
  await m.getByText(/Numerados: 3 de/).waitFor();
  await m.getByRole('button', { name: 'Deshacer último' }).click();
  await pulsar(otros[2]);
  assert.equal(
    await m.locator(`.pin-mapa[data-pin="${otros[2]}"]`).getAttribute('data-numero'),
    '3',
  );
  await m.getByRole('button', { name: 'Terminar' }).click();
  const elegidos = [encima, otros[4], otros[2]];
  const numerado = [...elegidos, ...movido.filter((id) => !elegidos.includes(id))];
  await esperarOrden(m, numerado);
  await irA(m, 'Ruta');
  await m.locator('ul.ruta > li').first().waitFor();
  assert.deepEqual(await ordenRuta(m, 3), elegidos);
  ok('numerar tocando pines (con deshacer) cambia la lista de Ruta');

  // ------------------------------------------------ ordenar por cercanía
  await abrirMapa(m);
  await m.getByRole('button', { name: 'Ordenar por cercanía' }).click();
  const texto = await m.getByText(/En línea recta: antes/).innerText();
  const metros = (t) => Number(t[1].replace(',', '.')) * (t[2] === 'km' ? 1000 : 1);
  const cifras = [...texto.matchAll(/([\d,]+) (km|m)\b/g)].map(metros);
  assert.ok(cifras.length === 2 && cifras[1] < cifras[0], texto);
  await m.waitForFunction(
    (ids) =>
      [...document.querySelectorAll('.paradas .parada')].map((e) => e.dataset.cliente).join() !==
      ids,
    numerado.join(),
  );
  await m.getByRole('button', { name: 'Deshacer', exact: true }).click();
  await esperarOrden(m, numerado);
  ok(`ordenar por cercanía (${texto.replace('En línea recta: ', '')}) y deshacer`);

  // ------------------------------------------------ tarjeta de parada
  await m.locator(`.pin-mapa[data-pin="${encima}"]`).click();
  const hoja = m.getByRole('dialog');
  const google = await hoja.getByRole('link', { name: /Google Maps/ }).getAttribute('href');
  const waze = await hoja.getByRole('link', { name: /Waze/ }).getAttribute('href');
  assert.match(
    google,
    /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=4\.\d+,-74\.\d+$/,
  );
  assert.match(waze, /^https:\/\/waze\.com\/ul\?ll=4\.\d+,-74\.\d+&navigate=yes$/);
  assert.equal(await hoja.getByRole('link', { name: /Waze/ }).getAttribute('rel'), 'noopener');
  await hoja.getByRole('link', { name: 'Abrir ficha' }).waitFor();
  assert.equal(await hoja.getByRole('button', { name: 'Corregir ubicación' }).count(), 0);
  await m.keyboard.press('Escape');
  ok('pin: nombre, cuota, Google Maps, Waze y ficha; el cobrador no corrige ubicaciones');

  // ------------------------------------------------ sin señal
  await m.getByText('Todo enviado').first().waitFor({ timeout: 20000 });
  await contexto.setOffline(true);
  await m.getByText('Sin conexión', { exact: true }).first().waitFor();
  const [a] = await nombres(m);
  await m.getByRole('button', { name: `Bajar ${a}`, exact: true }).click();
  const sinSenal = [numerado[1], numerado[0], ...numerado.slice(2)];
  await esperarOrden(m, sinSenal);
  await m.getByText('1 sin enviar').first().waitFor();
  await m.reload();
  await m.getByRole('heading', { name: /Hola/ }).waitFor();
  await tecleaPin(m, '123456');
  await m.locator('.pin-mapa').first().waitFor({ timeout: 20000 });
  await esperarOrden(m, sinSenal);
  await m.getByText('1 sin enviar').first().waitFor();
  ok('sin señal: reordena, recarga con PIN, el mapa abre y el orden se conserva');
  await contexto.setOffline(false);
  await m.getByText('Todo enviado').first().waitFor({ timeout: 20000 });
  const enviado = await m.evaluate(() => window.__kuadraDemo.recibidos.plan_ruta.at(-1));
  assert.deepEqual(enviado.plan.orden.slice(0, 3), sinSenal.slice(0, 3));
  await esperarOrden(m, sinSenal);
  ok('al volver la señal se envía el orden');

  // ------------------------------------------------ ubicación de clientes
  const sin = m.locator('.sin-ubicacion');
  assert.equal(await sin.count(), 3);
  const uno = await sin.first().getAttribute('data-cliente');
  await sin
    .first()
    .getByRole('button', { name: /^Usar mi ubicación/ })
    .click();
  await m.locator(`.sin-ubicacion[data-cliente="${uno}"]`).waitFor({ state: 'detached' });
  const dos = await sin.first().getAttribute('data-cliente');
  await sin
    .first()
    .getByRole('button', { name: /^Marcar en el mapa/ })
    .click();
  await m.getByText(/Toca el mapa donde queda/).waitFor();
  await m.getByTestId('lienzo').click({ position: { x: 30, y: 30 } });
  await m.locator(`.sin-ubicacion[data-cliente="${dos}"]`).waitFor({ state: 'detached' });
  await m.getByText('Todo enviado').first().waitFor({ timeout: 20000 });
  const ubicados = await m.evaluate(() =>
    window.__kuadraDemo.recibidos.ubicacion_cliente.map((u) => [u.p_cliente_id, u.p_lat, u.p_lng]),
  );
  assert.deepEqual(
    ubicados.map((u) => u[0]),
    [uno, dos],
  );
  assert.deepEqual(ubicados[0].slice(1), [4.6412, -74.0705]);
  ok('ubicación de cliente: con el GPS y marcando en el mapa; llega al servidor');

  // Punto de partida
  await m.getByLabel('Nombre del punto').fill('Oficina');
  await m.getByRole('button', { name: 'Salir desde donde estoy' }).click();
  await m.getByText('Sales desde Oficina.').waitFor();
  const vuelta = m.getByRole('checkbox', { name: 'Volver al punto de partida' });
  await vuelta.click(); // se marca cuando queda guardado en el teléfono
  await vuelta.and(m.locator(':checked')).waitFor();
  await m.getByRole('img', { name: 'Punto de partida: Oficina' }).waitFor();
  ok('punto de partida con nombre y vuelta al inicio');
  await contexto.close();

  // ------------------------------------------------ sin fondo de mapa
  {
    const { contexto: c } = await contextoMapa(navegador, MOVIL, { bloqueado: true });
    const p = await abrirDemo(c, '&rol=cobrador');
    await entrarConDemo(p);
    await abrirMapa(p);
    await p.getByText(AVISO).waitFor();
    const antes = await ordenMapa(p);
    const [n] = await nombres(p);
    await p.getByRole('button', { name: `Bajar ${n}`, exact: true }).click();
    await esperarOrden(p, [antes[1], antes[0], ...antes.slice(2)]);
    assert.ok(Number(await p.getByTestId('lienzo').getAttribute('data-puntos-linea')) > 1);
    await sinDesbordamiento(p, 'mapa sin fondo 390');
    ok('proveedor del mapa bloqueado: aviso, pines, línea y orden siguen funcionando');
    await c.close();
  }

  // ------------------------------------------------ escritorio (administradora)
  {
    const { contexto: c } = await contextoMapa(navegador, ESCRITORIO);
    const p = await abrirDemo(c);
    await entrarConDemo(p);
    await irA(p, 'Mapa');
    await p.locator('.pin-mapa').first().waitFor({ timeout: 20000 });
    const zona = await p.locator('.mapa__zona').boundingBox();
    const panel = await p.locator('.mapa__panel').boundingBox();
    assert.ok(panel.x >= zona.x + zona.width, 'mapa y lista lado a lado');
    await sinDesbordamiento(p, 'mapa 1366');
    await captura(p, 'mapa-escritorio');
    await p.locator('.parada__nombre').first().click();
    const h = p.getByRole('dialog');
    if ((await h.getByRole('button', { name: 'Corregir ubicación' }).count()) === 1) {
      await h.getByRole('button', { name: 'Corregir ubicación' }).click();
    }
    await h.getByText(/Vas a reemplazar la ubicación/).waitFor();
    await h.getByRole('button', { name: 'Marcar en el mapa' }).click();
    await p.getByRole('button', { name: 'Marcar el centro' }).click();
    await p.waitForFunction(() => window.__kuadraDemo.recibidos.ubicacion_cliente.length === 1);
    ok('escritorio: mapa y lista lado a lado; la administradora corrige con confirmación');
    await c.close();
  }
}
