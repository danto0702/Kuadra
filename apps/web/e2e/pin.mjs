// Cambiar mi PIN y reconectar la cuenta sin perder lo que no se ha enviado, a 320, 390 y PC.
import assert from 'node:assert/strict';
import { abrirDemo, entrarConDemo, tecleaPin } from './comun.mjs';

const VENTANAS = [
  ['320', { width: 320, height: 640 }],
  ['390', { width: 390, height: 844 }],
  ['pc', { width: 1366, height: 768 }],
];

/** Objetivos de al menos 48 px y nada (p. ej. Pascalbot) encima de ellos. */
async function revisarBotones(zona, donde) {
  const botones = zona.getByRole('button');
  for (let i = 0; i < (await botones.count()); i += 1) {
    const boton = botones.nth(i);
    if (await boton.isDisabled()) continue;
    await boton.scrollIntoViewIfNeeded();
    const r = await boton.evaluate((b) => {
      const c = b.getBoundingClientRect();
      const encima = document.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2);
      return { alto: c.height, ancho: c.width, libre: b.contains(encima), texto: b.textContent };
    });
    assert.ok(r.alto >= 47.5 && r.ancho >= 47.5, `${donde}: «${r.texto}» ${r.ancho}x${r.alto}`);
    assert.ok(r.libre, `${donde}: «${r.texto}» está tapado`);
  }
}

async function irA(pagina, ruta) {
  await pagina.evaluate((r) => {
    window.history.pushState({}, '', r);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, ruta);
}

async function recorrido(navegador, ok, sinDesbordamiento, [nombre, ventana]) {
  const contexto = await navegador.newContext({ viewport: ventana, hasTouch: nombre !== 'pc' });
  const pagina = await abrirDemo(contexto, '&rol=cobrador');
  await entrarConDemo(pagina);

  // --------------------------------------------------------- cambiar mi PIN
  await irA(pagina, '/mas');
  await pagina.getByRole('button', { name: 'Cambiar mi PIN' }).click();
  const hoja = pagina.getByRole('dialog', { name: 'Cambiar mi PIN' });
  await hoja.getByText('Tu PIN actual').waitFor();
  await revisarBotones(hoja, `cambiar PIN ${nombre}`);
  await sinDesbordamiento(pagina, `cambiar PIN ${nombre}`);
  await tecleaPin(pagina, '123456');
  await hoja.getByText('PIN nuevo', { exact: true }).waitFor();
  await tecleaPin(pagina, '482913');
  await hoja.getByText('Repite el PIN nuevo').waitFor();
  await tecleaPin(pagina, '482913');
  await hoja.getByText(/PIN cambiado/).waitFor();
  await hoja.getByRole('button', { name: 'Entendido' }).click();
  await pagina.getByRole('button', { name: 'Bloquear ahora' }).click();
  await pagina.getByRole('heading', { name: /Hola/ }).waitFor();
  await tecleaPin(pagina, '123456');
  await pagina.getByText(/PIN incorrecto/).waitFor();
  await tecleaPin(pagina, '482913');
  await pagina.getByRole('button', { name: 'Cambiar mi PIN' }).waitFor();
  ok(`PIN (${nombre}): se cambia, el anterior ya no abre y el nuevo sí`);

  // ------------------------------------------------------------- reconectar
  await irA(pagina, '/');
  await pagina.locator('ul.ruta > li').first().waitFor();
  await contexto.setOffline(true);
  for (let i = 0; i < 2; i += 1) {
    await pagina
      .getByRole('button', { name: /^Cobrar a/ })
      .first()
      .click();
    const cobro = pagina.getByRole('dialog');
    await cobro.getByRole('button', { name: 'Efectivo', exact: true }).click();
    await cobro.getByRole('button', { name: 'Confirmar', exact: true }).click();
    await cobro.getByRole('button', { name: 'Listo', exact: true }).click();
    await cobro.waitFor({ state: 'detached' });
  }
  await pagina.evaluate(() => window.__kuadraDemo.administradorCambiaPin('774411'));
  await contexto.setOffline(false);
  const aviso = pagina.getByTestId('aviso-reconectar');
  await aviso.waitFor();
  await pagina.getByText('2 sin enviar').first().waitFor();
  await revisarBotones(aviso, `aviso reconectar ${nombre}`);
  await sinDesbordamiento(pagina, `aviso reconectar ${nombre}`);
  await aviso.getByRole('button', { name: 'Reconectar' }).click();
  const reconectar = pagina.getByRole('dialog', { name: 'Reconectar tu cuenta' });
  await reconectar.getByText('PIN de tu cuenta').waitFor();
  await revisarBotones(reconectar, `reconectar ${nombre}`);
  await sinDesbordamiento(pagina, `reconectar ${nombre}`);
  await tecleaPin(pagina, '774411');
  await pagina.getByText(/sigue abriendo con tu PIN anterior/).waitFor();
  await pagina.getByText('Todo enviado').first().waitFor({ timeout: 20000 });
  await sinDesbordamiento(pagina, `reconectado ${nombre}`);
  const pagos = await pagina.evaluate(() => window.__kuadraDemo.resumen().pagos);
  assert.equal(pagos.length, 2);
  assert.ok(pagos.every((p) => p.intentos === 1));
  ok(`reconectar (${nombre}): los 2 cobros llegan una sola vez, sin borrar nada`);
  await contexto.close();
}

export async function e2ePin(navegador, ok, sinDesbordamiento) {
  await Promise.all(VENTANAS.map((v) => recorrido(navegador, ok, sinDesbordamiento, v)));
}
