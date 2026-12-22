// Páginas públicas, alta y documentos legales. Se ejecuta solo: `node e2e/publico.mjs`.
// La función kuadra-registro y Auth se simulan interceptando la red. Requiere build previo.
//   PUBLICO_PUERTO  puerto propio (4188)      PUBLICO_DIST  carpeta del build (dist)
//   CAPTURAS=1      regenera docs/capturas/etapa8-{planes,activar,legal}-*.png
//   CAPTURAS_APP=1  regenera public/capturas/*.webp desde la demostración
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUERTO = Number(process.env.PUBLICO_PUERTO ?? 4188);
const BASE = `http://localhost:${PUERTO}`;
const DIST = process.env.PUBLICO_DIST ?? 'dist';
const CAPTURAS = join(RAIZ, '..', '..', 'docs', 'capturas');
const MOVIL = { viewport: { width: 390, height: 844 }, hasTouch: true };
const PC = { viewport: { width: 1366, height: 900 } };
const CHICO = { viewport: { width: 320, height: 640 }, hasTouch: true };
const TOKEN = 'A'.repeat(43);
const LEGALES = [
  'politica-de-datos',
  'terminos',
  'reembolsos',
  'politica-de-cookies',
  'eliminar-mis-datos',
  'aviso-legal',
];
const ok = (m) => console.log(`ok  ${m}`);

const plan = (codigo, nombre, rutas, mensual, anual, extra, mas = {}) => ({
  codigo,
  nombre,
  descripcion: null,
  rutas_incluidas: rutas,
  precio_mensual: mensual,
  precio_anual: anual,
  precio_ruta_adicional: extra,
  soporte_prioritario: false,
  ayuda_inicial: false,
  recomendado: false,
  ...mas,
});
// Los de docs/SUSCRIPCIONES.md: en la app real salen de la base de datos.
const PLANES = {
  planes: [
    plan('independiente', 'Independiente', 1, 69000, 690000, null),
    plan('negocio', 'Negocio', 3, 179000, 1790000, 55000, { recomendado: true }),
    plan('crecimiento', 'Crecimiento', 8, 399000, 3990000, 50000, { soporte_prioritario: true }),
    plan('empresa', 'Empresa', 20, 799000, 7990000, 40000, {
      soporte_prioritario: true,
      ayuda_inicial: true,
    }),
  ],
  contacto: { whatsapp: null, correo: null },
};

const servidor = spawn(
  process.execPath,
  [
    join(RAIZ, '..', '..', 'node_modules', 'vite', 'bin', 'vite.js'),
    'preview',
    '--port',
    String(PUERTO),
    '--strictPort',
    '--outDir',
    DIST,
  ],
  { cwd: RAIZ, stdio: 'ignore' },
);
for (let i = 0; ; i += 1) {
  if (
    await fetch(BASE).then(
      (r) => r.ok,
      () => false,
    )
  )
    break;
  if (i > 100) throw new Error('La vista previa no arrancó. ¿Corriste "npm run build"?');
  await new Promise((r) => setTimeout(r, 200));
}

const navegador = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium',
  args: ['--no-sandbox'],
});

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
const json = (ruta, estado, cuerpo) =>
  ruta.fulfill({
    status: estado,
    headers: CORS,
    contentType: 'application/json',
    body: JSON.stringify(cuerpo),
  });

/**
 * Contexto con la función simulada. `respuestas[accion](cuerpo)` devuelve [estado, json].
 * Devuelve además lo pedido, para comprobar qué se envió.
 */
async function nuevo(medida, respuestas = {}, { consentido = true, sw = 'block' } = {}) {
  const contexto = await navegador.newContext({ ...medida, serviceWorkers: sw, locale: 'es-CO' });
  if (consentido) {
    await contexto.addInitScript(() =>
      localStorage.setItem('pascalia_consentimiento', JSON.stringify({ v: 1 })),
    );
  }
  const pedidos = [];
  await contexto.route(/supabase\.co\//, async (ruta) => {
    const peticion = ruta.request();
    if (peticion.method() === 'OPTIONS') return ruta.fulfill({ status: 204, headers: CORS });
    const url = new URL(peticion.url());
    const cuerpo = peticion.postDataJSON() ?? {};
    const clave = url.pathname.endsWith('/kuadra-registro')
      ? cuerpo.accion
      : url.pathname.split('/').pop();
    pedidos.push({ clave, cuerpo, url: peticion.url(), cabeceras: peticion.headers() });
    const responder = respuestas[clave] ?? (clave === 'planes' ? () => [200, PLANES] : null);
    if (!responder) return json(ruta, 500, { error: 'interno', mensaje: 'sin simular' });
    const [estado, datos] = responder(cuerpo);
    return json(ruta, estado, datos);
  });
  const pagina = await contexto.newPage();
  const errores = [];
  pagina.on('pageerror', (e) => errores.push(e.message));
  return { contexto, pagina, pedidos, errores };
}

async function sinDesborde(pagina, donde) {
  const r = await pagina.evaluate(() => ({
    ancho: document.documentElement.scrollWidth,
    visible: document.documentElement.clientWidth,
  }));
  assert.ok(r.ancho <= r.visible, `${donde}: desborda (${r.ancho} > ${r.visible})`);
}

/** Botones, campos y enlaces que no van dentro de un párrafo miden al menos 48 px. */
async function objetivos(pagina, donde) {
  const chicos = await pagina.evaluate(() =>
    [...document.querySelectorAll('button, select, summary, input, a')]
      .filter((e) => !e.closest('p, section li, .casilla, .trampa, td, .saltar, .pl-skip'))
      .filter((e) => !['checkbox', 'radio'].includes(e.type))
      .map((e) => ({
        t: (e.textContent || e.id || e.tagName).trim(),
        r: e.getBoundingClientRect(),
      }))
      .filter((e) => e.r.width > 0 && e.r.left >= 0 && e.r.height < 47.5)
      .map((e) => `${e.t} (${Math.round(e.r.height)})`),
  );
  assert.deepEqual(chicos, [], `${donde}: objetivos menores de 48 px`);
}

async function captura(pagina, nombre, completa = true) {
  if (!process.env.CAPTURAS) return;
  mkdirSync(CAPTURAS, { recursive: true });
  // Las imágenes diferidas deben estar cargadas antes de la foto completa.
  await pagina.evaluate(async () => {
    for (const i of document.images) i.loading = 'eager';
    await Promise.all([...document.images].map((i) => i.decode().catch(() => undefined)));
    await document.fonts.ready;
  });
  await pagina.screenshot({ path: join(CAPTURAS, `etapa8-${nombre}.png`), fullPage: completa });
}

async function capturasDeLaApp() {
  const sharp = require('sharp');
  const destino = join(RAIZ, 'public', 'capturas');
  mkdirSync(destino, { recursive: true });
  const foto = async (medida, ruta, archivo, recorte) => {
    const { contexto, pagina } = await nuevo({ ...medida, deviceScaleFactor: 2 });
    await pagina.goto(`${BASE}/?demo=1`);
    await pagina.getByLabel('Usuario').fill('demo');
    for (const d of '123456') await pagina.getByRole('button', { name: d, exact: true }).click();
    await pagina.getByRole('checkbox', { name: /Acepto los/ }).check();
    await pagina.getByRole('checkbox', { name: /mayor de 18/ }).check();
    await pagina.getByRole('button', { name: 'Entrar', exact: true }).click();
    await pagina.locator('ul.ruta > li').first().waitFor({ timeout: 15000 });
    if (ruta !== '/') {
      await pagina
        .getByRole('navigation', { name: 'Principal' })
        .getByRole('link', { name: ruta })
        .click();
      await pagina.getByRole('heading', { name: 'Por ruta' }).waitFor({ timeout: 15000 });
    }
    await pagina.waitForTimeout(500);
    const png = await pagina.screenshot();
    await sharp(png).resize(recorte).webp({ quality: 80 }).toFile(join(destino, archivo));
    await contexto.close();
  };
  await foto({ viewport: { width: 390, height: 760 } }, '/', 'ruta.webp', { width: 585 });
  await foto({ viewport: { width: 1366, height: 780 } }, 'Reportes', 'reportes.webp', {
    width: 1600,
  });
  ok('capturas de la demostración regeneradas (public/capturas)');
}

async function planes() {
  for (const [nombre, medida] of [
    ['movil', MOVIL],
    ['pc', PC],
    ['320', CHICO],
  ]) {
    const { contexto, pagina, errores } = await nuevo(medida);
    const cargados = [];
    pagina.on('request', (r) => cargados.push(r.url()));
    await pagina.goto(`${BASE}/planes`);
    await pagina.getByRole('heading', { name: 'Negocio' }).waitFor();
    assert.equal(await pagina.getAttribute('html', 'lang'), 'es-CO');
    assert.match(await pagina.title(), /Planes/);
    assert.equal(await pagina.locator('meta[name="robots"]').count(), 0);
    assert.equal(await pagina.getByText('más IVA, si aplica', { exact: true }).count(), 4);
    assert.equal(
      await pagina.getByRole('link', { name: 'Ver demostración' }).first().getAttribute('href'),
      '/?demo=1',
    );
    assert.equal(await pagina.getByText('$ 179.000').count(), 1);
    await captura(pagina, `planes-${nombre}`);
    await pagina.getByRole('radio', { name: 'Pago anual' }).check();
    await pagina.getByText('$ 1.790.000').waitFor();
    await pagina.locator('.plan__ahorro').getByText('$ 358.000').waitFor();
    assert.match(
      await pagina.locator('.plan--recomendado .plan__ahorro').innerText(),
      /^Ahorras \$\s358\.000 frente a pagar 12 meses\.$/,
    );
    await pagina.getByText('Ruta adicional: $ 550.000 al año').waitFor();
    await sinDesborde(pagina, `planes ${nombre}`);
    await objetivos(pagina, `planes ${nombre}`);
    // Sin sesión ni base local: ni la app ni Supabase se descargan.
    assert.ok(
      !cargados.some((u) => /\/assets\/(App|contexto|entorno|apiSupabase)-/.test(u)),
      'cargó la app',
    );
    const bases = await pagina.evaluate(async () =>
      (await indexedDB.databases()).map((d) => d.name),
    );
    assert.deepEqual(bases, []);
    assert.deepEqual(errores, []);
    await contexto.close();
    ok(`planes ${nombre}: precios del servidor, ahorro anual, 48 px, sin desborde ni app`);
  }

  // Respaldo cuando falla la función: mensaje y contacto, sin precios.
  const caido = await nuevo(MOVIL, { planes: () => [500, { error: 'interno', mensaje: 'x' }] });
  await caido.pagina.goto(`${BASE}/planes`);
  await caido.pagina.getByText('No pudimos cargar los precios.').waitFor();
  assert.equal(await caido.pagina.getByText(/\$ [\d.]+/).count(), 0);
  await captura(caido.pagina, 'planes-sin-servicio-movil', false);
  await caido.contexto.close();
  ok('planes sin servicio: contacto y ningún precio escrito en el código');
}

async function solicitud() {
  const { contexto, pagina, pedidos } = await nuevo(MOVIL, {
    solicitar: () => [200, { ok: true }],
  });
  await pagina.goto(`${BASE}/planes`);
  await pagina.getByRole('link', { name: 'Pedir la prueba del plan Negocio' }).click();
  assert.equal(await pagina.getByLabel(/Plan que te interesa/).inputValue(), 'negocio');
  const autoriza = pagina.getByRole('checkbox', { name: /Autorizo a PascalIA/ });
  const mayor = pagina.getByRole('checkbox', { name: /mayor de 18/ });
  assert.equal(await autoriza.isChecked(), false);
  assert.equal(await mayor.isChecked(), false);
  const trampa = pagina.locator('input[name="sitio"]');
  assert.equal(await trampa.getAttribute('tabindex'), '-1');
  assert.ok((await trampa.boundingBox()).x < 0);

  await pagina.getByRole('button', { name: 'Enviar solicitud' }).click();
  await pagina.getByText('Revisa los campos marcados.').waitFor();
  assert.equal(
    await pagina.evaluate(() => document.activeElement?.getAttribute('aria-invalid')),
    'true',
  );
  assert.equal(pedidos.filter((p) => p.clave === 'solicitar').length, 0);
  await captura(pagina, 'planes-formulario-errores-movil', false);

  await pagina.getByLabel('Tu nombre').fill('Ana Ejemplo');
  await pagina.getByLabel('Empresa o negocio').fill('Comercial Ficticia');
  await pagina.getByLabel('Correo').fill('Ana@Ejemplo.test');
  await pagina.getByLabel('WhatsApp', { exact: true }).fill('300 000 0000');
  await pagina.getByLabel(/Rutas que manejas/).fill('2');
  await autoriza.check();
  await mayor.check();
  // Teclado: desde el último campo de texto, Tab no cae en la trampa.
  await pagina.getByLabel(/Plan que te interesa/).focus();
  await pagina.keyboard.press('Tab');
  assert.equal(await autoriza.evaluate((e) => e === document.activeElement), true);
  await pagina.getByRole('button', { name: 'Enviar solicitud' }).click();
  await pagina.getByRole('heading', { name: 'Recibimos tu solicitud' }).waitFor();
  const enviado = pedidos.find((p) => p.clave === 'solicitar').cuerpo;
  assert.deepEqual(enviado, {
    accion: 'solicitar',
    persona: 'Ana Ejemplo',
    empresa: 'Comercial Ficticia',
    correo: 'ana@ejemplo.test',
    telefono: '300 000 0000',
    rutas: 2,
    plan: 'negocio',
    autoriza_datos: true,
    mayor_edad: true,
    politica_version: '1.0',
    sitio: '',
  });
  await captura(pagina, 'planes-solicitud-enviada-movil', false);
  await contexto.close();
  ok('solicitud: casillas sin marcar, trampa fuera del tabulador, errores, envío y confirmación');
}

const invitacion = (mas = {}) => [
  200,
  {
    empresa: 'Comercial Ficticia',
    persona: 'Ana Ejemplo',
    correo: 'ana@ejemplo.test',
    cuenta_existente: false,
    cuenta_confirmada: false,
    ...mas,
  },
];

async function activar() {
  for (const [nombre, medida] of [
    ['movil', MOVIL],
    ['pc', PC],
    ['320', CHICO],
  ]) {
    let intentos = 0;
    const { contexto, pagina, pedidos, errores } = await nuevo(medida, {
      consultar: () => invitacion(),
      activar: () =>
        ++intentos === 1
          ? [409, { error: 'usuario_ocupado', mensaje: 'Ese usuario ya está en uso.' }]
          : [200, { ok: true, correo: 'ana@ejemplo.test' }],
    });
    const salientes = [];
    pagina.on('request', (r) => salientes.push(r.url()));
    await pagina.goto(`${BASE}/activar#t=${TOKEN}`);
    await pagina.getByRole('heading', { name: 'Activa Comercial Ficticia' }).waitFor();
    assert.equal(new URL(pagina.url()).hash, '', 'el token sigue en la dirección');
    assert.equal(
      await pagina.locator('meta[name="robots"]').getAttribute('content'),
      'noindex, nofollow',
    );
    const guardado = await pagina.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
    assert.ok(!guardado.includes(TOKEN));
    assert.ok(!salientes.some((u) => u.includes(TOKEN)));
    const acepta = pagina.getByRole('checkbox', { name: /Acepto los/ });
    assert.equal(await acepta.isChecked(), false);
    const clave = pagina.getByLabel('Crea tu contraseña');
    assert.equal(await clave.getAttribute('type'), 'password');
    await pagina.getByLabel('Usuario').fill('ana');
    await clave.fill('corta');
    await pagina.getByRole('button', { name: 'Crear mi empresa' }).click();
    await pagina.getByText('Usa al menos 10 caracteres.').last().waitFor();
    await clave.fill('una-clave-larga');
    await pagina.getByRole('button', { name: 'Mostrar contraseña' }).click();
    assert.equal(await clave.getAttribute('type'), 'text');
    await pagina.getByRole('button', { name: 'Ocultar contraseña' }).click();
    await acepta.check();
    await sinDesborde(pagina, `activar ${nombre}`);
    await objetivos(pagina, `activar ${nombre}`);
    await captura(pagina, `activar-${nombre}`);
    await pagina.getByRole('button', { name: 'Crear mi empresa' }).click();
    await pagina.getByText('Ese usuario ya está en uso. Elige otro.').waitFor();
    await pagina.getByLabel('Usuario').fill('ana.ejemplo');
    await pagina.getByRole('button', { name: 'Crear mi empresa' }).click();
    await pagina.getByRole('heading', { name: 'Tu empresa quedó activa' }).waitFor();
    const enviado = pedidos.filter((p) => p.clave === 'activar').at(-1).cuerpo;
    assert.equal(enviado.token, TOKEN);
    assert.equal(enviado.acepta, true);
    assert.equal(enviado.version_terminos, '1.0');
    if (nombre === 'movil') await captura(pagina, 'activar-lista-movil', false);
    await pagina.getByRole('link', { name: 'Entrar con mi correo' }).click();
    await pagina.getByLabel('Correo').waitFor();
    assert.deepEqual(errores, []);
    await contexto.close();
    ok(
      `activar ${nombre}: token fuera de la dirección, usuario ocupado, alta y entrada con correo`,
    );
  }

  // Enlace vencido y enlace incompleto.
  const vencido = await nuevo(MOVIL, {
    consultar: () => [410, { error: 'enlace_no_valido', mensaje: 'x' }],
  });
  await vencido.pagina.goto(`${BASE}/activar#t=${TOKEN}`);
  await vencido.pagina.getByRole('heading', { name: 'El enlace ya no sirve' }).waitFor();
  await captura(vencido.pagina, 'activar-vencido-movil', false);
  await vencido.pagina.goto(`${BASE}/activar`);
  await vencido.pagina.reload();
  await vencido.pagina.getByRole('heading', { name: 'Abre el enlace desde tu correo' }).waitFor();
  await vencido.contexto.close();
  ok('activar: enlace vencido e incompleto');

  // Cuenta PascalIA existente: entra con su contraseña y llama la RPC.
  const sesion = {
    access_token: 'a.b.c',
    refresh_token: 'r',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: 4102444800,
    user: {
      id: '00000000-0000-4000-8000-000000000001',
      aud: 'authenticated',
      email: 'ana@ejemplo.test',
    },
  };
  let rpc = 0;
  const existente = await nuevo(MOVIL, {
    consultar: () => invitacion({ cuenta_existente: true, cuenta_confirmada: true }),
    token: (c) =>
      c.password === 'mi-clave-de-siempre'
        ? [200, sesion]
        : [400, { error: 'invalid_grant', error_description: 'x' }],
    activar_solicitud: () => (++rpc === 1 ? [409, { code: '23505', message: 'x' }] : [200, 'org']),
    logout: () => [200, {}],
  });
  const p = existente.pagina;
  await p.goto(`${BASE}/activar#t=${TOKEN}`);
  await p.getByText('tu contraseña no cambia').waitFor();
  await p.getByLabel('Usuario').fill('ana');
  await p.getByLabel('Contraseña de tu cuenta PascalIA').fill('equivocada');
  await p.getByRole('checkbox', { name: /Acepto los/ }).check();
  await captura(p, 'activar-cuenta-existente-movil');
  await p.getByRole('button', { name: 'Crear mi empresa' }).click();
  await p.getByText('La contraseña no es correcta.').waitFor();
  await p.getByLabel('Contraseña de tu cuenta PascalIA').fill('mi-clave-de-siempre');
  await p.getByRole('button', { name: 'Crear mi empresa' }).click();
  await p.getByText('Ese usuario ya está en uso. Elige otro.').waitFor();
  await p.getByRole('button', { name: 'Crear mi empresa' }).click();
  await p.getByRole('heading', { name: 'Tu empresa quedó activa' }).waitFor();
  const llamada = existente.pedidos.filter((x) => x.clave === 'activar_solicitud').at(-1);
  assert.deepEqual(llamada.cuerpo, {
    p_token: TOKEN,
    p_usuario: 'ana',
    p_persona: 'Ana Ejemplo',
    p_version_terminos: '1.0',
  });
  assert.equal(llamada.cabeceras['content-profile'], 'kuadra');
  assert.ok(existente.pedidos.some((x) => x.clave === 'logout' && x.url.includes('scope=local')));
  assert.equal(existente.pedidos.filter((x) => x.clave === 'activar').length, 0);
  await existente.contexto.close();
  ok('activar con cuenta existente: entra, llama activar_solicitud y cierra solo esta sesión');

  const sinConfirmar = await nuevo(MOVIL, {
    consultar: () => invitacion({ cuenta_existente: true }),
  });
  await sinConfirmar.pagina.goto(`${BASE}/activar#t=${TOKEN}`);
  await sinConfirmar.pagina.getByRole('heading', { name: 'Falta un paso con tu cuenta' }).waitFor();
  await sinConfirmar.contexto.close();
  ok('activar: cuenta sin confirmar pide escribirnos');

  const clave = await nuevo(MOVIL, { cambiar_clave: () => [200, { ok: true }] });
  await clave.pagina.goto(`${BASE}/clave#t=${TOKEN}`);
  await clave.pagina.getByLabel('Contraseña nueva').fill('otra-clave-larga');
  assert.equal(new URL(clave.pagina.url()).hash, '');
  assert.equal(
    await clave.pagina.locator('meta[name="robots"]').getAttribute('content'),
    'noindex, nofollow',
  );
  await objetivos(clave.pagina, 'clave');
  await captura(clave.pagina, 'activar-clave-movil', false);
  await clave.pagina.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await clave.pagina.getByRole('heading', { name: 'Contraseña cambiada' }).waitFor();
  await clave.contexto.close();
  ok('clave: cambia la contraseña y borra el fragmento');
}

async function legal() {
  for (const [nombre, medida] of [
    ['movil', MOVIL],
    ['pc', PC],
    ['320', CHICO],
  ]) {
    const { contexto, pagina } = await nuevo(medida);
    for (const slug of LEGALES) {
      await pagina.goto(`${BASE}/${slug}/`);
      await pagina.getByText('Borrador pendiente de revisión jurídica.').waitFor();
      await pagina.locator('footer.pl-legal').waitFor();
      assert.equal(await pagina.getAttribute('html', 'lang'), 'es-CO');
      assert.ok(
        (await pagina.locator('meta[name="description"]').getAttribute('content')).length > 40,
      );
      await sinDesborde(pagina, `${slug} ${nombre}`);
      await objetivos(pagina, `${slug} ${nombre}`);
      if (nombre !== '320' && ['politica-de-datos', 'terminos', 'aviso-legal'].includes(slug)) {
        await captura(pagina, `legal-${slug}-${nombre}`, false);
      }
    }
    await contexto.close();
    ok(`documentos legales ${nombre}: seis páginas, sin desborde`);
  }
}

/** Aceptar y rechazar cuestan lo mismo; en la app el aviso no tapa nada. */
async function consentimiento() {
  for (const [boton, esperado] of [
    ['Rechazar opcionales', false],
    ['Aceptar todas', true],
  ]) {
    for (const ruta of ['/terminos/', '/planes', '/?demo=1']) {
      const { contexto, pagina } = await nuevo(CHICO, {}, { consentido: false });
      await pagina.goto(`${BASE}${ruta}`);
      const aviso = pagina.getByRole(ruta === '/terminos/' ? 'dialog' : 'region', {
        name: 'Cookies y almacenamiento',
      });
      await aviso.waitFor();
      // En la app (y en /planes) el botón de rechazo se llama distinto para no confundirse con
      // el "Rechazar" de la verificación.
      const rechazo = ruta === '/terminos/' ? 'Rechazar opcionales' : 'Solo necesarias';
      const botones = await Promise.all(
        [rechazo, 'Aceptar todas'].map((n) =>
          aviso.getByRole('button', { name: n }).evaluate((e) => {
            const s = getComputedStyle(e);
            return [s.backgroundColor, s.color, s.fontWeight, s.borderColor, e.offsetHeight];
          }),
        ),
      );
      assert.deepEqual(botones[0], botones[1], 'los botones no pesan igual');
      if (ruta === '/?demo=1' && !esperado) {
        // El teclado del PIN se puede usar aun sin decidir.
        await pagina.getByRole('heading', { name: 'Entra a tu ruta' }).waitFor();
        await captura(pagina, 'legal-aviso-en-la-app-320', false);
        await pagina.getByRole('button', { name: '1', exact: true }).click();
        assert.equal(await aviso.evaluate((e) => getComputedStyle(e).position), 'static');
      }
      if (ruta === '/terminos/' && !esperado) await captura(pagina, 'legal-aviso-320', false);
      await aviso.getByRole('button', { name: esperado ? boton : rechazo }).click();
      await aviso.waitFor({ state: 'detached' });
      const g = await pagina.evaluate(() =>
        JSON.parse(localStorage.getItem('pascalia_consentimiento')),
      );
      assert.equal(g.analitica, esperado);
      await contexto.close();
    }
  }
  ok('consentimiento: mismo esfuerzo para aceptar y rechazar, en documentos, planes y app');
}

/** Con el service worker activo, las páginas legales no se responden con la app. */
async function conServiceWorker() {
  const { contexto, pagina } = await nuevo(MOVIL, {}, { sw: 'allow' });
  await pagina.goto(`${BASE}/`);
  await pagina.evaluate(() => navigator.serviceWorker.ready);
  await pagina.reload();
  await pagina.waitForFunction(() => navigator.serviceWorker.controller !== null);
  for (const slug of LEGALES) {
    for (const ruta of [`/${slug}/`, `/${slug}`]) {
      await pagina.goto(`${BASE}${ruta}`);
      await pagina.getByText('Borrador pendiente de revisión jurídica.').waitFor();
    }
  }
  await contexto.setOffline(true);
  await pagina.goto(`${BASE}/terminos/`);
  await pagina.getByRole('heading', { name: 'Términos y condiciones de Kuadra' }).waitFor();
  await contexto.close();
  ok('service worker: documentos propios, con y sin barra final, y disponibles sin señal');
}

async function acceso() {
  const { contexto, pagina } = await nuevo(CHICO);
  await pagina.goto(`${BASE}/?demo=1`);
  await pagina.getByText('¿Olvidaste tu contraseña?').click();
  await pagina.getByRole('link', { name: /WhatsApp/ }).waitFor();
  assert.equal(
    await pagina
      .getByRole('link', { name: 'Conoce los planes o pide tu prueba' })
      .getAttribute('href'),
    '/planes',
  );
  for (const nombre of ['Términos', 'Privacidad y datos', 'Aviso legal']) {
    const href = await pagina
      .getByRole('navigation', { name: 'Documentos legales' })
      .getByRole('link', { name: nombre })
      .getAttribute('href');
    assert.match(href, /^\/[a-z-]+\/$/);
  }
  await sinDesborde(pagina, 'acceso 320');
  await contexto.close();
  ok('acceso: planes, ayuda de contraseña y documentos locales');
}

let fallo = false;
try {
  if (process.env.CAPTURAS_APP) await capturasDeLaApp();
  else {
    // Contextos separados: las suites corren en paralelo.
    const r = await Promise.allSettled(
      [planes, solicitud, activar, legal, consentimiento, conServiceWorker, acceso].map((f) => f()),
    );
    for (const x of r.filter((x) => x.status === 'rejected')) {
      console.error(x.reason);
      fallo = true;
    }
  }
} finally {
  await navegador.close();
  servidor.kill();
}
if (fallo) process.exit(1);
console.log('Páginas públicas: OK');
