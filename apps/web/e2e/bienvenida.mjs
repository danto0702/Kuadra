// Bienvenida, selector de perfil y tutorial del primer ingreso en la app real, con Supabase
// simulado interceptando la red. CAPTURAS=bienvenida guarda docs/capturas/bienvenida-*.png.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { RAIZ_WEB, tecleaPin, URL_BASE } from './comun.mjs';

const CAPTURAS = join(RAIZ_WEB, '..', '..', 'docs', 'capturas');
const MEDIDAS = [
  ['320', { viewport: { width: 320, height: 640 }, hasTouch: true }],
  ['movil', { viewport: { width: 390, height: 844 }, hasTouch: true }],
  ['pc', { viewport: { width: 1366, height: 900 } }],
];
const PERFIL = {
  id: '00000000-0000-4000-8000-000000000001',
  usuario: 'ana.ejemplo',
  nombre: 'Ana Ejemplo',
};
const ORG = {
  org_id: '00000000-0000-4000-8000-0000000000aa',
  org_nombre: 'Comercial Ficticia',
  rol: 'admin',
  config: {},
  rutas: [],
};
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
};

async function nuevo(navegador, medida) {
  const contexto = await navegador.newContext({
    ...medida,
    deviceScaleFactor: 2,
    serviceWorkers: 'block',
    locale: 'es-CO',
  });
  await contexto.addInitScript(() =>
    localStorage.setItem('pascalia_consentimiento', JSON.stringify({ v: 1 })),
  );
  const pedidos = [];
  await contexto.route(/supabase\.co\//, async (ruta) => {
    const peticion = ruta.request();
    if (peticion.method() === 'OPTIONS') return ruta.fulfill({ status: 204, headers: CORS });
    const clave = new URL(peticion.url()).pathname.split('/').pop();
    pedidos.push(clave);
    const respuestas = {
      token: {
        access_token: 'a.b.c',
        refresh_token: 'r',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: 4102444800,
        user: { id: PERFIL.id, aud: 'authenticated', email: 'ana@ejemplo.test' },
      },
      perfiles: [PERFIL],
      mis_contextos: [ORG],
    };
    return ruta.fulfill({
      status: 200,
      headers: CORS,
      contentType: 'application/json',
      body: JSON.stringify(respuestas[clave] ?? []),
    });
  });
  const pagina = await contexto.newPage();
  const errores = [];
  pagina.on('pageerror', (e) => errores.push(e.message));
  return { contexto, pagina, pedidos, errores };
}

async function captura(pagina, nombre, completa = true) {
  if (process.env.CAPTURAS !== 'bienvenida') return;
  mkdirSync(CAPTURAS, { recursive: true });
  await pagina.evaluate(() => document.fonts.ready);
  await pagina.screenshot({
    path: join(CAPTURAS, `bienvenida-${nombre}.png`),
    fullPage: completa,
    animations: 'disabled',
  });
}

async function altos(localizador, donde) {
  for (const e of await localizador.all()) {
    const caja = await e.boundingBox();
    assert.ok(caja && caja.height >= 47.5, `${donde}: ${await e.innerText()} ${caja?.height}px`);
  }
}

/** Recorre el tutorial abierto: tarjeta dentro de la pantalla y sin tapar lo resaltado. */
async function recorrer(pagina, donde, sinDesbordamiento, alPaso = async () => {}) {
  const dialogo = pagina.getByRole('dialog');
  const { width, height } = pagina.viewportSize();
  let resaltados = 0;
  for (let n = 1; ; n += 1) {
    const cuenta = await dialogo.getByText(/^Paso \d+ de \d+$/).innerText();
    const [, actual, total] = /Paso (\d+) de (\d+)/.exec(cuenta);
    assert.equal(Number(actual), n);
    // Espera a que se reubique la tarjeta.
    await pagina.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
    const t = await dialogo.boundingBox();
    assert.ok(
      t.x >= 0 && t.y >= 0 && t.x + t.width <= width + 0.5 && t.y + t.height <= height + 0.5,
      `${donde} paso ${n}: la tarjeta se sale ${JSON.stringify(t)}`,
    );
    const anillo = pagina.getByTestId('tour-anillo');
    if (await anillo.count()) {
      resaltados += 1;
      const a = await anillo.boundingBox();
      const seCruzan =
        a.x < t.x + t.width && t.x < a.x + a.width && a.y < t.y + t.height && t.y < a.y + a.height;
      assert.ok(!seCruzan, `${donde} paso ${n}: la tarjeta tapa lo resaltado`);
      assert.ok(a.x >= -3 && a.y >= -3 && a.x + a.width <= width + 3, `${donde}: anillo fuera`);
    }
    await sinDesbordamiento(pagina, `${donde} paso ${n}`);
    await altos(dialogo.getByRole('button'), `${donde} paso ${n}`);
    // El texto largo se desplaza dentro de la tarjeta, nunca de lado.
    assert.ok(
      await dialogo.locator('.tour__cuerpo').evaluate((e) => e.scrollWidth <= e.clientWidth),
      `${donde} paso ${n}: el texto desborda`,
    );
    await alPaso(n);
    if (actual === total) return { pasos: n, resaltados };
    await dialogo.getByRole('button', { name: 'Siguiente' }).click();
  }
}

export async function e2eBienvenida(navegador, ok, sinDesbordamiento) {
  for (const [nombre, medida] of MEDIDAS) {
    const { contexto, pagina, pedidos, errores } = await nuevo(navegador, medida);
    await pagina.goto(`${URL_BASE}/`);
    await pagina.getByRole('heading', { name: '¿Cómo vas a usar Kuadra?' }).waitFor();
    assert.deepEqual(pedidos, [], 'la bienvenida no llama al servidor');
    await sinDesbordamiento(pagina, `bienvenida ${nombre}`);
    await altos(pagina.locator('button.perfil, .perfil__acciones .boton'), `bienvenida ${nombre}`);
    await captura(pagina, nombre);

    await pagina.getByRole('button', { name: /^Cobrador/ }).click();
    await pagina.getByRole('heading', { name: 'Entra a tu ruta' }).waitFor();
    await sinDesbordamiento(pagina, `acceso cobrador ${nombre}`);
    await pagina.reload();
    await pagina.getByRole('heading', { name: 'Entra a tu ruta' }).waitFor();
    if (nombre === 'movil') await captura(pagina, 'acceso-cobrador-movil');
    await pagina.getByRole('button', { name: 'Cambiar perfil' }).click();
    await pagina.getByRole('button', { name: /^Dueño o administrador/ }).click();
    await pagina.getByRole('heading', { name: 'Entra a tu empresa' }).waitFor();
    await sinDesbordamiento(pagina, `acceso dueño ${nombre}`);
    if (nombre === 'movil') await captura(pagina, 'acceso-dueno-movil');
    assert.deepEqual(pedidos, []);

    await pagina.getByLabel('Correo').fill('ana@ejemplo.test');
    await pagina.getByLabel('Contraseña').fill('una-clave-ficticia');
    await pagina.getByRole('checkbox', { name: /Acepto los/ }).check();
    await pagina.getByRole('checkbox', { name: /mayor de 18/ }).check();
    await pagina.getByRole('button', { name: 'Entrar', exact: true }).click();
    await pagina.getByText('PIN nuevo de 6 dígitos').waitFor();
    await tecleaPin(pagina, '246810');
    await pagina.getByText('Repite el PIN').waitFor();
    await tecleaPin(pagina, '246810');

    await pagina.getByRole('dialog').waitFor({ timeout: 15000 });
    const r = await recorrer(pagina, `tutorial ${nombre}`, sinDesbordamiento, async (n) => {
      if (n === 1 || n === 8 || (n === 4 && nombre === '320')) {
        await captura(pagina, `tutorial-${nombre}-paso${n}`, false);
      }
    });
    assert.equal(r.pasos, 8);
    assert.equal(r.resaltados, 5, 'pasos con sección resaltada');
    await pagina.getByRole('button', { name: 'Crear mi primera ruta' }).click();
    await pagina.getByRole('button', { name: 'Nueva ruta' }).waitFor();
    assert.equal(new URL(pagina.url()).pathname, '/configuracion/rutas');
    const marcas = await pagina.evaluate(() => localStorage.getItem('kuadra.tutorial'));
    assert.deepEqual(JSON.parse(marcas), [`${PERFIL.id}:admin`]);
    assert.deepEqual(errores, []);
    await contexto.close();
    ok(`bienvenida y tutorial ${nombre}: selector, acceso, 8 pasos sin tapar, primera ruta`);
  }

  // El tutorial del cobrador (textos largos) se repite desde «Más», también en la demostración.
  for (const [nombre, medida] of MEDIDAS) {
    const { contexto, pagina } = await nuevo(navegador, medida);
    await pagina.goto(`${URL_BASE}/?demo=1&rol=cobrador`);
    await pagina.getByRole('button', { name: 'Entrar a la demostración' }).click();
    await pagina.locator('ul.ruta > li').first().waitFor({ timeout: 15000 });
    assert.equal(await pagina.getByRole('dialog').count(), 0, 'en la demo no se abre solo');
    await pagina
      .getByRole('navigation', { name: 'Principal' })
      .getByRole('link', { name: 'Más', exact: true })
      .click();
    await pagina.getByRole('heading', { name: 'Tu perfil' }).scrollIntoViewIfNeeded();
    if (nombre === 'movil') await captura(pagina, 'mas-perfil-movil', false);
    await pagina.getByRole('button', { name: 'Ver tutorial' }).click();
    const r = await recorrer(
      pagina,
      `tutorial cobrador ${nombre}`,
      sinDesbordamiento,
      async (n) => {
        if (n === 4) await captura(pagina, `tutorial-cobrador-${nombre}`, false);
      },
    );
    assert.equal(r.pasos, 7);
    assert.equal(r.resaltados, 5);
    await pagina.keyboard.press('Escape');
    await pagina.getByRole('dialog').waitFor({ state: 'detached' });
    await contexto.close();
    ok(`tutorial cobrador ${nombre}: repetir desde Más, resaltado, Escape`);
  }
}
