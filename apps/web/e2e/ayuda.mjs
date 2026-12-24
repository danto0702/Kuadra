// Ayuda: Pascalbot, guías paso a paso y /ayuda sobre la demostración, a 320, 390 y PC, también sin
// señal. CAPTURAS=ayuda guarda docs/capturas/ayuda-*.png.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { abrirDemo, entrarConDemo, RAIZ_WEB, URL_BASE } from './comun.mjs';

const CAPTURAS = join(RAIZ_WEB, '..', '..', 'docs', 'capturas');
const MEDIDAS = [
  ['320', { viewport: { width: 320, height: 640 }, hasTouch: true }],
  ['movil', { viewport: { width: 390, height: 844 }, hasTouch: true }],
  ['pc', { viewport: { width: 1366, height: 900 } }],
];
const BOT = 'Pascalbot: ayuda de Kuadra';

async function captura(pagina, nombre) {
  if (process.env.CAPTURAS !== 'ayuda') return;
  mkdirSync(CAPTURAS, { recursive: true });
  await pagina.evaluate(() => document.fonts.ready);
  await pagina.screenshot({
    path: join(CAPTURAS, `ayuda-${nombre}.png`),
    animations: 'disabled',
  });
}

const seCruzan = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Al final de la lista, el botón de Pascalbot no queda encima de ese elemento. */
async function noTapa(pagina, localizador, donde) {
  await pagina.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const bot = await pagina.getByRole('button', { name: BOT }).boundingBox();
  const otro = await localizador.boundingBox();
  assert.ok(otro && !seCruzan(bot, otro), `${donde}: Pascalbot tapa ${JSON.stringify(otro)}`);
}

/** Con cada tecla a la vista, se puede tocar y Pascalbot no la cubre. */
async function tecladoLibre(pagina, donde) {
  const bot = pagina.getByRole('button', { name: BOT });
  for (const tecla of await pagina.locator('.tecla').all()) {
    for (const bloque of ['end', 'center']) {
      await tecla.evaluate((e, block) => e.scrollIntoView({ block }), bloque);
      const [a, b] = [await tecla.boundingBox(), await bot.boundingBox()];
      assert.ok(!seCruzan(a, b), `${donde}: Pascalbot tapa la tecla ${await tecla.innerText()}`);
    }
  }
  await pagina.evaluate(() => window.scrollTo(0, 0));
  const caja = await bot.boundingBox();
  assert.ok(
    caja.y >= 0 && caja.y + caja.height <= pagina.viewportSize().height,
    `${donde}: oculto`,
  );
}

async function preguntar(chat, texto) {
  await chat.getByRole('textbox', { name: 'Escribe tu duda' }).fill(texto);
  await chat.getByRole('button', { name: 'Enviar' }).click();
}

async function guiaCompleta(pagina, donde, sinDesbordamiento, nombre) {
  const dialogo = pagina.getByRole('dialog');
  const { width, height } = pagina.viewportSize();
  let resaltados = 0;
  for (let n = 1; ; n += 1) {
    const cuenta = await dialogo.getByText(/^Paso \d+ de \d+$/).innerText();
    const [, actual, total] = /Paso (\d+) de (\d+)/.exec(cuenta);
    assert.equal(Number(actual), n);
    // La pantalla carga y el anillo se acomoda.
    await pagina.waitForTimeout(900);
    const t = await dialogo.boundingBox();
    assert.ok(
      t.x >= 0 && t.y >= 0 && t.x + t.width <= width + 0.5 && t.y + t.height <= height + 0.5,
      `${donde} paso ${n}: la tarjeta se sale ${JSON.stringify(t)}`,
    );
    const anillo = pagina.getByTestId('tour-anillo');
    if (await anillo.count()) {
      resaltados += 1;
      const a = await anillo.boundingBox();
      assert.ok(!seCruzan(a, t), `${donde} paso ${n}: la tarjeta tapa lo resaltado`);
      assert.ok(a.y >= -3 && a.y + a.height <= height + 3, `${donde} paso ${n}: anillo fuera`);
    }
    await sinDesbordamiento(pagina, `${donde} paso ${n}`);
    for (const b of await dialogo.getByRole('button').all()) {
      assert.ok((await b.boundingBox()).height >= 47.5, `${donde} paso ${n}: botón bajo`);
    }
    if (n === 2 && nombre) await captura(pagina, `guia-${nombre}`);
    if (actual === total) break;
    await dialogo.getByRole('button', { name: 'Siguiente' }).click();
  }
  await dialogo.getByRole('button', { name: 'Listo' }).click();
  await dialogo.waitFor({ state: 'detached' });
  return resaltados;
}

export async function e2eAyuda(navegador, ok, sinDesbordamiento) {
  const recorrido = async ([nombre, medida]) => {
    const donde = `ayuda ${nombre}`;
    const contexto = await navegador.newContext({ ...medida, locale: 'es-CO' });
    const pagina = await abrirDemo(contexto, '&rol=cobrador');
    const errores = [];
    pagina.on('pageerror', (e) => errores.push(e.message));
    const bot = pagina.getByRole('button', { name: BOT });
    const chat = pagina.getByRole('dialog', { name: 'Pascalbot' });
    const seccion = (n) =>
      pagina
        .getByRole('navigation', { name: 'Principal' })
        .getByRole('link', { name: n, exact: true });

    const caja = await bot.boundingBox();
    assert.ok(caja.width >= 60 && caja.height >= 60, `${donde}: botón ${caja.width}`);
    await pagina.getByText('¿Dudas? Pregúntame').waitFor();
    await captura(pagina, `acceso-${nombre}`);
    await tecladoLibre(pagina, `${donde} acceso`);
    await entrarConDemo(pagina);
    await noTapa(pagina, pagina.getByRole('button', { name: /^Cobrar a/ }).last(), `${donde} ruta`);
    await pagina.evaluate(() => window.scrollTo(0, 0));

    // Sin señal desde antes de abrir la ayuda por primera vez: el panel sale del precache.
    await contexto.setOffline(true);
    await bot.click();
    await chat.getByRole('log').waitFor();
    await chat.getByText(/entraste como cobrador/).waitFor();
    assert.equal(await pagina.getByText('¿Dudas? Pregúntame').count(), 0);
    await sinDesbordamiento(pagina, `${donde} chat`);
    await chat.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
    const panel = await chat.boundingBox();
    const { width, height } = pagina.viewportSize();
    assert.ok(panel.x >= 0 && panel.y >= 0 && panel.x + panel.width <= width + 0.5);
    assert.ok(panel.y + panel.height <= height + 0.5, `${donde}: el panel se sale`);
    if (nombre === 'pc') assert.equal(Math.round(panel.width), 400);
    await captura(pagina, `chat-saludo-${nombre}`);
    await preguntar(chat, 'me ekivoque de cliente');
    await chat.getByText('¿Cómo deshago un cobro?', { exact: true }).waitFor();
    await sinDesbordamiento(pagina, `${donde} respuesta`);
    for (const b of await chat.locator('button, a').all()) {
      const c = await b.boundingBox();
      if (c) assert.ok(c.height >= 47.5, `${donde}: ${await b.innerText()} ${c.height}px`);
    }
    for (const img of await chat.locator('img').all()) {
      assert.ok(
        await img.evaluate((i) => i.complete && i.naturalWidth > 0),
        `${donde}: sin imagen sin señal`,
      );
    }
    await captura(pagina, `chat-respuesta-${nombre}`);
    await preguntar(chat, 'quien gano el partido');
    await chat.getByText(/No sé responder eso todavía/).waitFor();
    await chat.getByRole('link', { name: 'Escribir por WhatsApp' }).waitFor();
    const cabeza = await chat.getByRole('button', { name: 'Cerrar', exact: true }).boundingBox();
    assert.ok(cabeza.y >= panel.y, `${donde}: el encabezado del chat se corrió`);
    const campo = await chat.getByRole('textbox', { name: 'Escribe tu duda' }).boundingBox();
    assert.ok(campo.y > panel.y + panel.height - 90, `${donde}: el campo no quedó abajo`);
    await captura(pagina, `chat-no-sabe-${nombre}`);
    await chat.getByRole('button', { name: 'Ir a Cobros' }).click();
    await chat.waitFor({ state: 'detached' });
    await pagina.getByRole('heading', { level: 1, name: 'Cobros' }).waitFor();
    await bot.click();
    await chat.getByText('quien gano el partido').waitFor();
    await pagina.keyboard.press('Escape');
    await chat.waitFor({ state: 'detached' });
    assert.ok(await bot.evaluate((e) => e === document.activeElement), `${donde}: foco`);

    // Centro de ayuda y una guía completa, todavía sin señal.
    if (nombre === 'pc') await pagina.getByRole('link', { name: 'Ayuda', exact: true }).click();
    else {
      await seccion('Más').click();
      await pagina.getByRole('link', { name: 'Centro de ayuda' }).click();
    }
    await pagina.getByRole('heading', { level: 1, name: 'Ayuda' }).waitFor();
    await pagina.getByText(/^0 de \d+ vistas$/).waitFor();
    await sinDesbordamiento(pagina, `${donde} /ayuda`);
    await captura(pagina, `centro-${nombre}`);
    await noTapa(pagina, pagina.locator('details.ayuda__pregunta').last(), `${donde} /ayuda`);
    await pagina.getByRole('button', { name: /^Cobrar una cuota/ }).click();
    await pagina.getByRole('dialog').waitFor();
    const resaltados = await guiaCompleta(pagina, donde, sinDesbordamiento, nombre);
    assert.equal(resaltados, 3, `${donde}: pasos resaltados`);
    const marcas = await pagina.evaluate(() => localStorage.getItem('kuadra.demo.guias'));
    assert.match(marcas, /:cobrador:cobrar-cuota/);
    if (nombre === 'pc') await pagina.getByRole('link', { name: 'Ayuda', exact: true }).click();
    else {
      await seccion('Más').click();
      await pagina.getByRole('link', { name: 'Centro de ayuda' }).click();
    }
    await pagina.getByText(/^1 de \d+ vistas$/).waitFor();

    // Bloqueada: el teclado queda libre, solo se responde lo público y no queda conversación.
    await seccion('Más').click();
    await noTapa(
      pagina,
      pagina.getByRole('button', { name: 'Cerrar sesión y borrar datos de este teléfono' }),
      `${donde} más`,
    );
    await pagina.getByRole('button', { name: 'Bloquear ahora' }).click();
    await pagina.getByRole('heading', { name: /Hola/ }).waitFor();
    await tecladoLibre(pagina, `${donde} PIN`);
    await captura(pagina, `pin-${nombre}`);
    await bot.click();
    await chat.getByRole('log').waitFor();
    assert.equal(await chat.getByText('quien gano el partido').count(), 0);
    assert.equal(await chat.getByText(/entraste como/).count(), 0);
    await pagina.keyboard.press('Escape');

    // Y recargando sin señal la ayuda sigue ahí.
    await pagina.reload();
    await pagina.getByRole('button', { name: BOT }).click();
    await chat.getByRole('log').waitFor();
    assert.deepEqual(errores, []);
    await contexto.close();

    // Planes: la conversación solo se descarga al tocar.
    const publico = await navegador.newContext({ ...medida, serviceWorkers: 'block' });
    await publico.addInitScript(() =>
      localStorage.setItem('pascalia_consentimiento', JSON.stringify({ v: 1 })),
    );
    await publico.route(/supabase\.co\//, (r) => r.abort());
    const planes = await publico.newPage();
    const pedidos = [];
    planes.on('request', (r) => pedidos.push(r.url()));
    await planes.goto(`${URL_BASE}/planes`);
    await planes.getByRole('button', { name: BOT }).waitFor();
    assert.ok(!pedidos.some((u) => /PanelBot|paquete-|\/App-/.test(u)), `${donde}: carga de más`);
    await planes.getByRole('button', { name: BOT }).click();
    await planes.getByRole('dialog', { name: 'Pascalbot' }).getByRole('log').waitFor();
    assert.ok(!pedidos.some((u) => /\/App-|apiSupabase|entorno-/.test(u)), `${donde}: app`);
    await sinDesbordamiento(planes, `${donde} planes`);
    await captura(planes, `planes-${nombre}`);
    await publico.close();
    ok(`ayuda ${nombre}: bot, ir a la pantalla, guía completa, /ayuda, sin señal y sin tapar`);
  };
  await Promise.all(MEDIDAS.map(recorrido));

  // Todas las guías de cada perfil, de principio a fin, en la pantalla más angosta y en PC.
  const guias = async (rol, [nombre, medida]) => {
    const donde = `guías ${rol} ${nombre}`;
    const contexto = await navegador.newContext({ ...medida, locale: 'es-CO' });
    const pagina = await abrirDemo(contexto, `&rol=${rol}`);
    const errores = [];
    pagina.on('pageerror', (e) => errores.push(e.message));
    await entrarConDemo(pagina);
    const abrirAyuda = async () => {
      if (nombre !== 'pc') {
        await pagina
          .getByRole('navigation', { name: 'Principal' })
          .getByRole('link', { name: 'Más', exact: true })
          .click();
        await pagina.getByRole('link', { name: 'Centro de ayuda' }).click();
      } else await pagina.getByRole('link', { name: 'Ayuda', exact: true }).click();
      await pagina.getByRole('heading', { level: 1, name: 'Ayuda' }).waitFor();
    };
    await abrirAyuda();
    const botones = pagina.locator('[data-guia]');
    await botones.first().waitFor();
    const ids = await botones.evaluateAll((l) => l.map((b) => b.dataset.guia));
    assert.ok(ids.length >= 6, `${donde}: ${ids.length} guías`);
    for (const id of ids) {
      await pagina.locator(`[data-guia="${id}"]`).click();
      await pagina.getByRole('dialog').waitFor();
      const resaltados = await guiaCompleta(pagina, `${donde} ${id}`, sinDesbordamiento);
      assert.ok(resaltados >= 1, `${donde} ${id}: no resaltó nada`);
      await abrirAyuda();
    }
    await pagina.getByText(`${ids.length} de ${ids.length} vistas`).waitFor();
    assert.deepEqual(errores, []);
    await contexto.close();
    ok(`${donde}: ${ids.length} completas`);
  };
  await Promise.all(
    ['cobrador', 'supervisor', 'admin'].flatMap((rol) =>
      [MEDIDAS[0], MEDIDAS[2]].map((m) => guias(rol, m)),
    ),
  );
}
