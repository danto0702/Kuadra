// Asistente de ruta: tarjeta, voz (con un reconocedor simulado), confirmación, homónimos, recibo y
// configuración, a 320, 390 y PC. CAPTURAS=<carpeta> guarda imágenes a 360 px.
import assert from 'node:assert/strict';
import { abrirDemo, entrarConDemo, URL_BASE } from './comun.mjs';

/** Sustituye al reconocedor del navegador: la prueba decide qué «oye». Y anota lo que se dice. */
function simularVoz() {
  window.__dichos = [];
  window.__voz = null;
  class Reconocedor {
    start() {
      window.__voz = this;
      setTimeout(() => this.onstart?.(), 0);
    }
    stop() {
      this.onend?.();
    }
    abort() {
      this.abortada = true;
    }
    oir(texto, final = true) {
      this.onresult?.({ results: [{ isFinal: final, length: 1, 0: { transcript: texto } }] });
    }
  }
  window.SpeechRecognition = Reconocedor;
  window.webkitSpeechRecognition = Reconocedor;
  window.SpeechSynthesisUtterance = class {
    constructor(texto) {
      this.text = texto;
    }
  };
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      getVoices: () => [],
      cancel() {},
      speak: (u) => window.__dichos.push(u.text),
    },
  });
}

const caja = async (locator) => {
  const c = await locator.boundingBox();
  assert.ok(c, 'elemento visible');
  return c;
};

async function abrir(navegador, viewport, rol = 'cobrador') {
  const contexto = await navegador.newContext({ viewport, hasTouch: viewport.width < 1024 });
  await contexto.addInitScript(simularVoz);
  const pagina = await abrirDemo(contexto, `&rol=${rol}`);
  await entrarConDemo(pagina);
  return { contexto, pagina };
}

const boton = (p, nombre) => p.getByRole('button', { name: nombre, exact: true });

async function decir(p, frase) {
  await p.waitForFunction(() => window.__voz && !window.__voz.abortada);
  await p.evaluate((t) => window.__voz.oir(t), frase);
}

/** Apodo del primer cliente de la lista con botón «Cobrar». */
async function primerCobrable(p) {
  const etiqueta = await p
    .getByRole('button', { name: /^Cobrar a / })
    .first()
    .getAttribute('aria-label');
  return etiqueta.replace('Cobrar a ', '');
}

export async function e2eVoz(navegador, ok, sinDesbordamiento) {
  const capturas = process.env.CAPTURAS;
  const foto = (p, nombre) =>
    capturas ? p.screenshot({ path: `${capturas}/${nombre}.png` }) : Promise.resolve();

  await Promise.all(
    [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      { width: 1366, height: 800 },
    ].map(async (viewport) => {
      const { contexto, pagina: p } = await abrir(navegador, viewport);
      const ancho = viewport.width;
      const tarjeta = p.locator('.asistente');
      await tarjeta.waitFor();
      await sinDesbordamiento(p, `asistente ${ancho}`);
      for (const nombre of ['Registrar por voz', 'Generar recibo', 'Escuchar']) {
        const c = await caja(boton(p, nombre));
        assert.ok(c.height >= 48, `${nombre}: ${c.height}px`);
      }
      // Pascalbot no tapa los botones de la tarjeta.
      const bot = await caja(p.locator('.pascalbot__boton, .pascalbot button').first());
      for (const nombre of ['Registrar por voz', 'Generar recibo', 'Escuchar']) {
        const c = await caja(boton(p, nombre));
        const seTocan =
          c.x < bot.x + bot.width &&
          bot.x < c.x + c.width &&
          c.y < bot.y + bot.height &&
          bot.y < c.y + c.height;
        if (ancho >= 390) assert.ok(!seTocan, `Pascalbot tapa «${nombre}» a ${ancho}`);
      }

      await boton(p, 'Escuchar').click();
      const antes = await p.getByTestId('asistente-faltan').innerText();
      const nombre = await primerCobrable(p);
      await boton(p, 'Registrar por voz').click();
      await boton(p, 'Usar el micrófono').click();
      await p.waitForFunction(() => window.__voz);
      await p.evaluate((n) => window.__voz.oir(`${n} pagó`, false), nombre);
      await p.getByText(`${nombre} pagó`, { exact: true }).waitFor();
      await sinDesbordamiento(p, `escuchando ${ancho}`);
      await decir(p, `${nombre} pagó 5.000`);
      const resumen = p.getByTestId('resumen-voz');
      await resumen.waitFor();
      assert.match(await resumen.innerText(), /5\.000 · Efectivo/);
      await sinDesbordamiento(p, `confirmación ${ancho}`);
      const confirmar = await caja(boton(p, 'Confirmar'));
      assert.ok(confirmar.height >= 48);
      await boton(p, 'Confirmar').click();
      await p.getByTestId('saldo-nuevo').waitFor();
      await boton(p, 'Listo').click();
      await p.waitForFunction(
        (a) => document.querySelector('[data-testid="asistente-faltan"]')?.textContent !== a,
        antes,
      );
      await p.waitForFunction(() => window.__dichos.length === 2);
      for (const dicho of await p.evaluate(() => window.__dichos)) {
        assert.ok(!/\$|\d{3}|\d\.\d|saldo|pesos|mora/i.test(dicho), `dijo plata: ${dicho}`);
      }
      // El cobro llega una sola vez.
      await boton(p, 'Sincronizar').click();
      await p.waitForFunction(() => window.__kuadraDemo.recibidos.pagos.length >= 1);
      assert.equal(await p.evaluate(() => window.__kuadraDemo.recibidos.pagos.length), 1);

      await boton(p, 'Generar recibo').click();
      await p.getByTestId('recibo-cliente').waitFor();
      assert.match(await p.getByTestId('recibo-cliente').innerText(), /5\.000/);
      await sinDesbordamiento(p, `recibo ${ancho}`);
      await p.keyboard.press('Escape');
      ok(
        `asistente ${ancho}x${viewport.height}: cobro por voz confirmado una vez, sin plata al hablar, recibo`,
      );
      await contexto.close();
    }),
  );

  // Sin señal se escribe; el cobro queda en el teléfono y llega una vez al volver.
  {
    const { contexto, pagina: p } = await abrir(navegador, { width: 390, height: 844 });
    const nombre = await primerCobrable(p);
    await contexto.setOffline(true);
    await boton(p, 'Registrar por voz').click();
    await boton(p, 'Prefiero escribir').click();
    await p.getByLabel('Escribe la frase').fill(`${nombre} pagó cinco mil`);
    await p.keyboard.press('Enter');
    await boton(p, 'Confirmar').click();
    await p.getByText(/Guardado en este teléfono/).waitFor();
    await boton(p, 'Listo').click();
    assert.equal(await p.evaluate(() => window.__kuadraDemo.recibidos.pagos.length), 0);
    assert.ok(!(await p.evaluate(() => window.__voz)), 'escribiendo no se abre el micrófono');
    await contexto.setOffline(false);
    await p.waitForFunction(() => window.__kuadraDemo.recibidos.pagos.length === 1, undefined, {
      timeout: 20000,
    });
    ok('sin señal escribiendo: el cobro queda en el teléfono y llega una sola vez');
    await contexto.close();
  }

  // Capturas a 360 px.
  if (capturas) {
    const { contexto, pagina: p } = await abrir(navegador, { width: 360, height: 740 });
    await p.locator('.asistente').waitFor();
    await p
      .getByRole('button', { name: 'Solo necesarias' })
      .click({ timeout: 2000 })
      .catch(() => {});
    await boton(p, 'Registrar por voz').scrollIntoViewIfNeeded();
    await p.locator('.asistente').evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await foto(p, '1-tarjeta');
    const nombre = await primerCobrable(p);
    await boton(p, 'Registrar por voz').click();
    await foto(p, '0-aviso');
    await boton(p, 'Usar el micrófono').click();
    await p.waitForFunction(() => window.__voz);
    await p.evaluate((n) => window.__voz.oir(`${n} pagó cinco`, false), nombre);
    await foto(p, '2-escuchando');
    await decir(p, `${nombre} pagó 5.000`);
    await p.getByTestId('resumen-voz').waitFor();
    await foto(p, '3-confirmacion');
    await boton(p, 'Confirmar').click();
    await boton(p, 'Listo').click();
    await boton(p, 'Registrar por voz').click();
    await decir(p, 'Ana Gómez pagó 5.000');
    await p.getByText(/más de uno parecido/).waitFor();
    await foto(p, '4-homonimos');
    await p.keyboard.press('Escape');
    await boton(p, 'Generar recibo').click();
    await p.getByTestId('recibo-cliente').waitFor();
    await foto(p, '5-recibo');
    await p.keyboard.press('Escape');
    await contexto.close();
    const admin = await abrir(navegador, { width: 360, height: 740 }, 'admin');
    await admin.pagina.evaluate(() => {
      window.history.pushState({}, '', '/configuracion/empresa');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    const campo = admin.pagina.getByLabel('Minutos por visita (opcional)');
    await campo.waitFor();
    await campo.scrollIntoViewIfNeeded();
    await foto(admin.pagina, '6-configuracion-empresa');
    await admin.pagina.evaluate(() => {
      window.history.pushState({}, '', '/configuracion/rutas');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await admin.pagina.getByRole('button', { name: /^Editar Ruta Centro/ }).click();
    await admin.pagina.getByLabel('Minutos por visita en esta ruta (opcional)').waitFor();
    await foto(admin.pagina, '7-configuracion-ruta');
    await admin.contexto.close();
    ok(`capturas a 360 px en ${capturas} (${URL_BASE})`);
  }
}
