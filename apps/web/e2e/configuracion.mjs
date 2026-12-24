// Etapa 8: una empresa vacía se configura desde la app hasta cobrar la primera cuota y renovar.
// CAPTURAS=1 guarda las pantallas en docs/capturas.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import jsQR from 'jsqr';
import sharp from 'sharp';
import { encode } from 'uqr';
import { abrirDemo, entrarConDemo, RAIZ_WEB, tecleaPin } from './comun.mjs';

const MOVIL = { viewport: { width: 390, height: 844 }, hasTouch: true };
const ESCRITORIO = { viewport: { width: 1366, height: 800 } };
const PANTALLAS = [
  '/',
  '/cobros',
  '/caja',
  '/clientes',
  '/clientes/nuevo',
  '/mapa',
  '/gastos',
  '/verificacion',
  '/reportes',
  '/mas',
  '/configuracion/rutas',
  '/configuracion/personas',
  '/configuracion/plantillas',
  '/configuracion/empresa',
  '/configuracion/pagos',
];

async function captura(pagina, nombre) {
  if (process.env.CAPTURAS !== '1') return;
  // La barra inferior fija taparía el contenido en una captura de página completa.
  const hoja = await pagina.getByRole('dialog').count();
  const estilo = await pagina.addStyleTag({
    content: hoja ? ':root{}' : '.nav--inferior,.superior,.lateral{position:static}',
  });
  if (!hoja) await pagina.evaluate(() => window.scrollTo(0, 0));
  await pagina.screenshot({
    path: join(RAIZ_WEB, '..', '..', 'docs', 'capturas', `etapa8-${nombre}.png`),
    fullPage: !hoja,
  });
  await estilo.evaluate((e) => e.remove());
}

/** Navega sin recargar: los datos de la demostración viven en memoria. */
const ir = (pagina, ruta) =>
  pagina.evaluate((r) => {
    window.history.pushState({}, '', r);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, ruta);

/** Ayer menos unos días, para que la primera cuota ya esté por cobrar. */
const haceDias = (n) =>
  new Date(Date.now() - n * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

async function alturaTactil(pagina, donde) {
  const bajos = await pagina.evaluate(() =>
    [...document.querySelectorAll('main .boton, [role=dialog] .boton, .guia__paso, main select')]
      .filter((e) => e.offsetParent && e.getBoundingClientRect().height < 47.5)
      .map((e) => e.textContent.trim().slice(0, 40)),
  );
  assert.deepEqual(bajos, [], `${donde}: controles de menos de 48 px`);
}

async function revisar(pagina, donde, sinDesbordamiento) {
  await sinDesbordamiento(pagina, donde);
  await alturaTactil(pagina, donde);
}

async function pasosListos(pagina, n) {
  await ir(pagina, '/');
  await pagina.getByText(`${n} de 6 pasos listos`).waitFor();
}

async function recorrido(navegador, opciones, sufijo, sinDesbordamiento) {
  const contexto = await navegador.newContext(opciones);
  const pagina = await abrirDemo(contexto, '&vacia=1');
  const errores = [];
  pagina.on('pageerror', (e) => errores.push(e.message));

  await pagina.getByLabel('Usuario').fill('demo');
  await tecleaPin(pagina, '123456');
  await pagina.getByRole('checkbox', { name: /Acepto los/ }).check();
  await pagina.getByRole('checkbox', { name: /mayor de 18/ }).check();
  await pagina.getByRole('button', { name: 'Entrar', exact: true }).click();
  await pagina.getByRole('heading', { name: 'Pon en marcha tu empresa' }).waitFor();
  await pagina.getByText('0 de 6 pasos listos').waitFor();
  await revisar(pagina, `inicio vacío ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `guia-inicio-${sufijo}`);

  // Sin rutas ninguna pantalla se rompe.
  for (const ruta of PANTALLAS) {
    await ir(pagina, ruta);
    await pagina.locator('main h1').first().waitFor();
    await sinDesbordamiento(pagina, `${ruta} sin rutas ${sufijo}`);
  }

  // 1 y 2: ruta con el propio administrador de cobrador.
  await ir(pagina, '/configuracion/rutas');
  await pagina.getByRole('button', { name: 'Nueva ruta' }).click();
  let hoja = pagina.getByRole('dialog');
  await hoja.getByLabel('Nombre de la ruta').fill('Ruta Centro (ficticia)');
  const cobrador = hoja.getByLabel('Cobrador');
  const yo = await cobrador.locator('option', { hasText: '(tú)' }).getAttribute('value');
  await cobrador.selectOption(yo);
  await revisar(pagina, `hoja de ruta ${sufijo}`, sinDesbordamiento);
  await hoja.getByRole('button', { name: 'Guardar ruta' }).click();
  await hoja.waitFor({ state: 'detached' });
  await revisar(pagina, `rutas ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `configuracion-${sufijo}`);

  // Además, una persona nueva con su PIN.
  await ir(pagina, '/configuracion/personas');
  await pagina.getByRole('button', { name: 'Nueva persona' }).click();
  hoja = pagina.getByRole('dialog');
  await hoja.getByLabel('Nombre completo').fill('Carlos Cobrador (ficticio)');
  await hoja.getByLabel('Usuario para entrar').fill('carlos.ficticio');
  await hoja.getByLabel('PIN de 6 dígitos').fill('482913');
  await revisar(pagina, `hoja de persona ${sufijo}`, sinDesbordamiento);
  await hoja.getByRole('button', { name: 'Crear persona' }).click();
  await hoja.waitFor({ state: 'detached' });
  await pagina.getByRole('button', { name: /Gestionar a Carlos/ }).waitFor();
  await revisar(pagina, `personas ${sufijo}`, sinDesbordamiento);
  await pasosListos(pagina, 2);

  // 3: plantilla con vista previa.
  await ir(pagina, '/configuracion/plantillas');
  await pagina.getByRole('button', { name: 'Nueva plantilla' }).click();
  hoja = pagina.getByRole('dialog');
  await hoja.getByLabel('Nombre de la plantilla').fill('Diario 10 (ficticia)');
  await hoja.getByLabel('Número de cuotas').fill('10');
  await hoja.getByLabel('Tasa total del crédito (%)').fill('20');
  await hoja.getByTestId('plan-total').waitFor();
  await revisar(pagina, `hoja de plantilla ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `plantilla-${sufijo}`);
  await hoja.getByRole('button', { name: 'Guardar plantilla' }).click();
  await hoja.waitFor({ state: 'detached' });

  await ir(pagina, '/configuracion/empresa');
  await pagina.getByRole('button', { name: 'Guardar reglas' }).waitFor();
  await revisar(pagina, `reglas ${sufijo}`, sinDesbordamiento);

  // 4: primer cliente.
  await ir(pagina, '/clientes/nuevo');
  await pagina.getByLabel('Nombre completo').fill('Tienda La Esquina (ficticia)');
  await pagina.getByRole('checkbox', { name: /autorizó/ }).check();
  await pagina.getByRole('button', { name: 'Guardar cliente' }).click();

  // 5: primer crédito desde la ficha; el doble toque no crea dos.
  await pagina.getByRole('button', { name: 'Nuevo crédito' }).click();
  hoja = pagina.getByRole('dialog');
  await hoja.getByLabel('Valor a prestar').fill('100000');
  await hoja.getByLabel('Fecha de inicio').fill(haceDias(5));
  await hoja.getByRole('button', { name: 'Ver plan de cuotas' }).click();
  assert.match(await hoja.getByTestId('plan-total').innerText(), /120\.000/);
  await revisar(pagina, `nuevo crédito ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `nuevo-credito-${sufijo}`);
  await hoja.getByRole('button', { name: 'Confirmar crédito' }).dblclick();
  await hoja.waitFor({ state: 'detached' });
  await pagina.getByRole('button', { name: 'Renovar crédito' }).waitFor();
  await pasosListos(pagina, 5);

  // 6: caja del día, y con eso la guía desaparece.
  await ir(pagina, '/caja');
  await pagina.getByLabel(/^Base de Ruta Centro/).fill('500000');
  await pagina.getByRole('button', { name: 'Abrir 1 caja' }).click();
  await pagina.getByRole('button', { name: /Ver caja de Ruta Centro/ }).waitFor();
  await ir(pagina, '/');
  const cobrar = pagina.getByRole('button', { name: /^Cobrar a Tienda/ });
  await cobrar.waitFor();
  await pagina
    .getByRole('heading', { name: 'Pon en marcha tu empresa' })
    .waitFor({ state: 'detached' });

  await cobrar.click();
  hoja = pagina.getByRole('dialog');
  await hoja.getByRole('button', { name: 'Efectivo', exact: true }).click();
  await hoja.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await hoja.getByRole('heading', { name: 'Cobro registrado' }).waitFor();
  await hoja.getByRole('button', { name: 'Listo', exact: true }).click();
  await hoja.waitFor({ state: 'detached' });

  // Renovar: se compensa el saldo y se entrega la diferencia.
  await ir(pagina, '/clientes');
  await pagina.getByRole('link', { name: /Tienda La Esquina/ }).click();
  await pagina.getByRole('button', { name: 'Renovar crédito' }).click();
  hoja = pagina.getByRole('dialog');
  await hoja.getByLabel('Valor a prestar').fill('200000');
  await hoja.getByRole('button', { name: 'Ver plan de cuotas' }).click();
  const pesos = async (id) => Number((await hoja.getByTestId(id).innerText()).replace(/\D/g, ''));
  const saldo = await pesos('saldo-compensa');
  assert.ok(saldo > 0 && saldo < 120_000, `saldo que se compensa: ${saldo}`);
  assert.equal(await pesos('efectivo-entrega'), 200_000 - saldo);
  await revisar(pagina, `renovación ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `renovacion-${sufijo}`);
  await hoja.getByRole('button', { name: 'Confirmar renovación' }).click();
  await hoja.waitFor({ state: 'detached' });

  // Editar el cliente desde la ficha.
  await pagina.getByRole('button', { name: 'Editar datos' }).click();
  hoja = pagina.getByRole('dialog');
  await revisar(pagina, `editar cliente ${sufijo}`, sinDesbordamiento);
  await hoja.getByLabel(/^Dirección/).fill('Calle ficticia 1');
  await hoja.getByRole('button', { name: 'Guardar cambios' }).click();
  await hoja.waitFor({ state: 'detached' });
  await pagina.getByText('Calle ficticia 1').first().waitFor();

  if (opciones.hasTouch) {
    await pagina.setViewportSize({ width: 320, height: 640 });
    for (const ruta of PANTALLAS) {
      await ir(pagina, ruta);
      await pagina.locator('main h1').first().waitFor();
      await sinDesbordamiento(pagina, `${ruta} a 320 px`);
    }
  }
  assert.deepEqual(errores, [], `errores en la página (${sufijo})`);
  await contexto.close();
}

async function cobradorSinAcceso(navegador) {
  const contexto = await navegador.newContext(MOVIL);
  const pagina = await abrirDemo(contexto, '&rol=cobrador');
  await entrarConDemo(pagina);
  await ir(pagina, '/mas');
  await pagina.getByRole('heading', { level: 1 }).waitFor();
  assert.equal(await pagina.getByRole('link', { name: 'Configuración' }).count(), 0);
  await ir(pagina, '/configuracion/personas');
  await pagina.getByText('Tu rol no puede ver la configuración').waitFor();
  assert.equal(await pagina.getByRole('button', { name: 'Nueva persona' }).count(), 0);
  await contexto.close();
}

/** QR EMVCo válido de un comercio que no existe. */
function emvFicticio() {
  const campo = (id, v) => `${id}${String(v.length).padStart(2, '0')}${v}`;
  const cuerpo = [
    campo('00', '01'),
    campo('01', '11'),
    campo('26', campo('00', 'co.ficticio.prueba') + campo('01', '0000000000')),
    campo('52', '0000'),
    campo('53', '170'),
    campo('58', 'CO'),
    campo('59', 'NEGOCIO FICTICIO'),
    campo('60', 'CIUDAD FICTICIA'),
    '6304',
  ].join('');
  let crc = 0xffff;
  for (const b of Buffer.from(cuerpo)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i += 1) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return cuerpo + crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Imagen PNG del QR, pintada en la página como una captura cualquiera. */
async function pngQr(pagina, texto) {
  const { data } = encode(texto, { ecc: 'M', border: 4 });
  const url = await pagina.evaluate((m) => {
    const lienzo = document.createElement('canvas');
    lienzo.width = lienzo.height = m.length * 8;
    const ctx = lienzo.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, lienzo.width, lienzo.height);
    ctx.fillStyle = '#000';
    m.forEach((f, y) => f.forEach((v, x) => v && ctx.fillRect(x * 8, y * 8, 8, 8)));
    return lienzo.toDataURL('image/png');
  }, data);
  return Buffer.from(url.split(',')[1], 'base64');
}

/** Lo que leería la cámara del cliente en el QR que está en pantalla. */
async function leerEnPantalla(pagina) {
  const foto = await pagina
    .getByRole('dialog', { name: 'QR del negocio' })
    .getByRole('img', { name: 'Código QR para pagar al negocio' })
    .screenshot();
  const { data, info } = await sharp(foto)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data;
}

async function abrirQrAlCobrar(pagina) {
  await ir(pagina, '/');
  await pagina
    .getByRole('button', { name: /^Cobrar a/ })
    .first()
    .click();
  const hoja = pagina.getByRole('dialog');
  await hoja.getByRole('button', { name: 'Digital', exact: true }).click();
  await hoja.getByRole('button', { name: 'Mostrar QR del negocio' }).click();
  await pagina.getByRole('dialog', { name: 'QR del negocio' }).waitFor();
}

async function qrYLlaves(navegador, opciones, sufijo, sinDesbordamiento) {
  const sw = await readFile(join(RAIZ_WEB, 'dist', 'sw.js'), 'utf8');
  assert.match(sw, /dibujo-qr-/, 'el dibujo del QR va en el precache');
  assert.doesNotMatch(sw, /lector-qr-/, 'el lector no ocupa el precache');

  const contexto = await navegador.newContext(opciones);
  const pagina = await abrirDemo(contexto);
  const errores = [];
  pagina.on('pageerror', (e) => errores.push(e.message));
  await entrarConDemo(pagina);
  await ir(pagina, '/configuracion/pagos');
  const texto = emvFicticio();
  await pagina.getByLabel('Imagen del QR').setInputFiles({
    name: 'qr-ficticio.png',
    mimeType: 'image/png',
    buffer: await pngQr(pagina, texto),
  });
  await pagina.getByText('A nombre de: NEGOCIO FICTICIO · CIUDAD FICTICIA').waitFor();
  await pagina.getByRole('img', { name: 'Código QR para pagar al negocio' }).waitFor();
  await pagina.getByLabel('Tipo de llave').selectOption('Nequi');
  await pagina.getByLabel('Número o llave').fill('300 000 0000');
  await pagina.getByRole('button', { name: 'Agregar llave' }).click();
  await revisar(pagina, `QR y llaves ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `pagos-${sufijo}`);
  await pagina.getByRole('button', { name: 'Guardar QR y llaves' }).click();
  // La demostración ya trae un QR y una llave: cambiarlos pide confirmación.
  await pagina.getByRole('button', { name: 'Sí, guardar' }).click();
  await pagina.getByText('cuando sincronicen con señal').waitFor();

  await abrirQrAlCobrar(pagina);
  assert.equal(await leerEnPantalla(pagina), texto, 'el QR en pantalla dice lo mismo');
  await pagina.getByText('3000000000').waitFor();
  await revisar(pagina, `QR al cobrar ${sufijo}`, sinDesbordamiento);
  if (opciones.hasTouch) {
    await pagina.setViewportSize({ width: 320, height: 640 });
    await sinDesbordamiento(pagina, 'QR al cobrar a 320 px');
    assert.equal(await leerEnPantalla(pagina), texto, 'legible a 320 px');
    await pagina.setViewportSize(opciones.viewport);
  }

  // Sin señal y desde cero: el dibujo sale del precache y el contenido, del teléfono.
  await contexto.setOffline(true);
  await pagina.reload();
  await tecleaPin(pagina, '123456');
  await abrirQrAlCobrar(pagina);
  assert.equal(await leerEnPantalla(pagina), texto, 'sin señal sigue dibujando');
  assert.deepEqual(errores, [], `errores en la página (QR ${sufijo})`);
  await contexto.close();
}

export async function e2eConfiguracion(navegador, ok, sinDesbordamiento) {
  await qrYLlaves(navegador, MOVIL, 'movil', sinDesbordamiento);
  await qrYLlaves(navegador, ESCRITORIO, 'pc', sinDesbordamiento);
  ok('QR y llaves: cargar imagen, guardar, mostrar al cobrar y leerlo, también sin señal');
  await recorrido(navegador, MOVIL, 'movil', sinDesbordamiento);
  ok(
    'empresa vacía en móvil: ruta, persona, plantilla, cliente, crédito, caja, cobro y renovación',
  );
  await recorrido(navegador, ESCRITORIO, 'pc', sinDesbordamiento);
  ok('empresa vacía en PC: mismo recorrido sin errores ni desbordes');
  await cobradorSinAcceso(navegador);
  ok('cobrador: sin Configuración en el menú y aviso claro al entrar por la dirección');
}
