import assert from 'node:assert/strict';
import {
  abrirDemo,
  abrirNavegador,
  entrarConDemo,
  iniciarServidor,
  tecleaPin,
  URL_BASE,
} from './comun.mjs';
import { e2eAyuda } from './ayuda.mjs';
import { e2eBienvenida, e2eDemo } from './bienvenida.mjs';
import { e2eCaja } from './caja.mjs';
import { e2eConfiguracion } from './configuracion.mjs';
import { e2eMapa } from './mapa.mjs';
import { e2ePin } from './pin.mjs';
import { e2ePlan } from './plan.mjs';
import { e2eVoz } from './voz.mjs';
import { e2eReportes } from './reportes.mjs';
import { e2eSoporte } from './soporte.mjs';

const servidor = await iniciarServidor();
const navegador = await abrirNavegador();
let fallo = false;
const ok = (m) => console.log(`ok  ${m}`);

/** Cuenta cada toque que el cobrador hace (para verificar "cobro en ≤3 toques"). */
let toques = 0;
async function toque(localizador) {
  toques += 1;
  await localizador.click();
}

async function sinDesbordamiento(pagina, donde) {
  const r = await pagina.evaluate(() => ({
    ancho: document.documentElement.scrollWidth,
    visible: document.documentElement.clientWidth,
  }));
  assert.ok(r.ancho <= r.visible, `${donde}: desborda (${r.ancho} > ${r.visible})`);
}

async function pendientes(pagina) {
  const txt = await pagina
    .getByRole('status')
    .filter({ hasText: /sin enviar|Todo enviado/ })
    .first()
    .innerText();
  const m = /(\d+) sin enviar/.exec(txt);
  return m ? Number(m[1]) : 0;
}

async function irA(pagina, enlace) {
  const nav = pagina.getByRole('navigation', { name: 'Principal' });
  await nav.getByRole('link', { name: enlace, exact: true }).click();
}

async function cobroEfectivo(pagina) {
  toques = 0;
  const boton = pagina.getByRole('button', { name: /^Cobrar a/ }).first();
  await toque(boton);
  const hoja = pagina.getByRole('dialog');
  await toque(hoja.getByRole('button', { name: 'Efectivo', exact: true }));
  await toque(hoja.getByRole('button', { name: 'Confirmar', exact: true }));
  await hoja.getByRole('heading', { name: 'Cobro registrado' }).waitFor();
  assert.ok(toques <= 3, `el cobro tomó ${toques} toques`);
  const saldo = await hoja.getByTestId('saldo-nuevo').innerText();
  assert.match(saldo, /^\$ [\d.]+$/);
  const wa = await hoja
    .getByRole('link', { name: /Enviar comprobante por WhatsApp/ })
    .getAttribute('href');
  assert.match(wa, /^https:\/\/wa\.me\/57\d{10}\?text=/);
  await hoja.getByRole('button', { name: 'Listo', exact: true }).click();
  await hoja.waitFor({ state: 'detached' });
  return toques;
}

async function llenarDigital(hoja, referencia) {
  await hoja.getByRole('radio', { name: /Cuenta del negocio/ }).check();
  await hoja.getByLabel('Banco o billetera').selectOption('Nequi');
  await hoja.getByLabel('Referencia del pago').fill(referencia);
}

try {
  const contexto = await navegador.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    hasTouch: true,
  });
  const pagina = await abrirDemo(contexto);
  assert.equal(await pagina.getAttribute('html', 'lang'), 'es-CO');
  ok('html lang=es-CO, service worker activo, pantalla de acceso');

  // ---------------------------------------------------------------- acceso
  assert.equal(await pagina.getByRole('checkbox', { name: /Acepto los/ }).isChecked(), false);
  assert.equal(await pagina.getByRole('checkbox', { name: /mayor de 18/ }).isChecked(), false);
  assert.equal(
    await pagina.getByRole('button', { name: 'Entrar', exact: true }).isDisabled(),
    true,
  );
  for (const d of '0123456789') {
    const caja = await pagina.getByRole('button', { name: d, exact: true }).boundingBox();
    assert.ok(
      caja && caja.height >= 56 && caja.width >= 56,
      `tecla ${d}: ${caja?.width}x${caja?.height}`,
    );
  }
  await sinDesbordamiento(pagina, 'acceso');
  ok('acceso: casillas sin marcar, teclas del PIN >= 56 px, sin desbordamiento');

  await entrarConDemo(pagina);
  await pagina.getByText('Datos de demostración ficticios').waitFor();
  ok('login con usuario y PIN (teclado propio)');

  // ------------------------------------------------------------------ ruta
  const filas = await pagina.locator('ul.ruta > li').count();
  assert.ok(filas >= 20, `filas: ${filas}`);
  const cobrar = pagina.getByRole('button', { name: /^Cobrar a/ });
  for (let i = 0; i < 5; i += 1) {
    const caja = await cobrar.nth(i).boundingBox();
    assert.ok(caja && caja.height >= 48, `Cobrar #${i} mide ${caja?.height}px`);
  }
  const enlaces = pagina.getByRole('navigation', { name: 'Principal' }).getByRole('link');
  assert.equal(await enlaces.count(), 4);
  for (let i = 0; i < 4; i += 1) {
    const caja = await enlaces.nth(i).boundingBox();
    assert.ok(caja && caja.height >= 48 && caja.width >= 48);
  }
  await pagina.getByText(/Cobrado hoy/).waitFor();
  await sinDesbordamiento(pagina, 'ruta 390');
  ok('ruta: filas, contador, botones Cobrar y navegación >= 48 px');

  // Búsqueda instantánea sin tildes
  await pagina.getByLabel('Buscar cliente').fill('peluqueria');
  const t0 = Date.now();
  const coinciden = await pagina.locator('ul.ruta > li').count();
  assert.ok(coinciden > 0 && coinciden < filas);
  assert.ok(Date.now() - t0 < 1000);
  await pagina.getByLabel('Buscar cliente').fill('');
  ok('búsqueda sin tildes filtra la ruta');

  // ---------------------------------------------------------- modo avión
  await contexto.setOffline(true);
  await pagina.getByText('Sin conexión', { exact: true }).first().waitFor();
  ok('modo avión activado');

  for (let i = 1; i <= 3; i += 1) {
    const usados = await cobroEfectivo(pagina);
    assert.ok(usados <= 3);
  }
  ok('3 cobros en efectivo, cada uno en 3 toques desde la lista (Cobrar, Efectivo, Confirmar)');

  // Digital (con QR del negocio)
  await toque(pagina.getByRole('button', { name: /^Cobrar a/ }).first());
  let hoja = pagina.getByRole('dialog');
  await hoja.getByRole('button', { name: 'Digital', exact: true }).click();
  await hoja.getByRole('button', { name: 'Mostrar QR del negocio' }).click();
  await pagina.getByRole('img', { name: /QR para pagar/ }).waitFor();
  await pagina.getByText('@negocio-demo (ficticia)').waitFor();
  await pagina.getByRole('button', { name: 'Cerrar' }).last().click();
  hoja = pagina.getByRole('dialog');
  await llenarDigital(hoja, 'E2E-0001');
  await hoja.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await hoja.getByRole('heading', { name: 'Cobro registrado' }).waitFor();
  await hoja
    .getByText(/Por verificar/)
    .first()
    .waitFor();
  await hoja.getByRole('button', { name: 'Listo', exact: true }).click();
  ok('cobro digital con QR del negocio, cuenta destino, banco y referencia (queda Por verificar)');

  // Mixto
  await pagina
    .getByRole('button', { name: /^Cobrar a/ })
    .first()
    .click();
  hoja = pagina.getByRole('dialog');
  await hoja.getByRole('button', { name: 'Mixto', exact: true }).click();
  await llenarDigital(hoja, 'E2E-0002');
  await hoja.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await hoja.getByRole('heading', { name: 'Cobro registrado' }).waitFor();
  await hoja.getByRole('button', { name: 'Listo', exact: true }).click();
  ok('cobro mixto (efectivo + digital con el mismo grupo)');

  // Novedad desde la ficha
  await pagina.locator('ul.ruta h2 a').first().click();
  await pagina.getByRole('heading', { level: 2, name: 'Novedades' }).waitFor();
  await sinDesbordamiento(pagina, 'ficha 390');
  await pagina.getByRole('button', { name: 'Registrar novedad' }).click();
  hoja = pagina.getByRole('dialog');
  await hoja.getByRole('radio', { name: 'Local cerrado' }).check();
  await hoja.getByRole('button', { name: 'Guardar novedad' }).click();
  await pagina.getByText('Local cerrado', { exact: false }).first().waitFor();
  ok('novedad registrada desde la ficha del cliente');

  // Gasto
  await irA(pagina, 'Más');
  await pagina.getByRole('link', { name: /Gastos/ }).click();
  await pagina.getByRole('heading', { level: 1, name: 'Gastos' }).waitFor();
  await pagina.getByRole('radio', { name: 'Gasolina' }).check();
  await pagina.getByLabel('Monto en pesos').fill('8000');
  await pagina.getByRole('button', { name: 'Guardar gasto' }).click();
  await pagina.getByText('Gasto guardado').waitFor();
  await sinDesbordamiento(pagina, 'gastos 390');
  ok('gasto registrado');

  // Cliente nuevo
  await irA(pagina, 'Más');
  await pagina.getByRole('link', { name: /Clientes/ }).click();
  await pagina.getByRole('link', { name: 'Nuevo cliente' }).click();
  await pagina.getByLabel('Nombre completo').fill('Cliente Prueba E2E');
  await pagina.getByRole('button', { name: 'Guardar cliente' }).click();
  await pagina.getByText('Confirma que el cliente autorizó').waitFor();
  await pagina.getByRole('checkbox', { name: /autorizó el tratamiento/ }).check();
  await pagina.getByRole('button', { name: 'Guardar cliente' }).click();
  await pagina.getByRole('heading', { level: 1, name: 'Cliente Prueba E2E' }).waitFor();
  ok('cliente nuevo con autorización de datos obligatoria');

  // 3 + 1 + 2 (mixto) pagos + novedad + gasto + cliente = 9 registros en la cola
  assert.equal(await pendientes(pagina), 9);
  ok('9 registros pendientes en la cola (indicador visible)');

  // ------------------------------------------- recargar sin conexión
  await pagina.reload();
  await pagina.getByRole('heading', { name: /Hola/ }).waitFor();
  await tecleaPin(pagina, '123456');
  await pagina.getByRole('heading', { level: 1, name: 'Cliente Prueba E2E' }).waitFor();
  await irA(pagina, 'Ruta');
  await pagina.locator('ul.ruta > li').first().waitFor();
  assert.equal(await pendientes(pagina), 9);
  await pagina.getByLabel('Buscar cliente').fill('prueba e2e');
  await pagina.getByText('Cliente Prueba E2E').first().waitFor();
  await pagina.getByLabel('Buscar cliente').fill('');
  const cobrado = await pagina.getByText(/Cobrado hoy/).innerText();
  assert.doesNotMatch(cobrado, /\$ 0 de/);
  ok('recarga sin conexión: desbloqueo con PIN, 9 pendientes y cobros conservados');

  // ------------------------------------------- base local cifrada
  // El último cobro fue a este cliente (la novedad se registró en su ficha).
  const nombreCobrado = await pagina.locator('ul.ruta h2 a').first().innerText();
  const cobradoAntes = await pagina.getByText(/Cobrado hoy/).innerText();
  await irA(pagina, 'Más');
  await pagina.getByRole('button', { name: 'Bloquear ahora' }).click();
  await pagina.getByRole('heading', { name: /Hola/ }).waitFor();
  const guardado = await pagina.evaluate(async () => {
    const pedir = (r) =>
      new Promise((res, rej) => {
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    const idb = await pedir(indexedDB.open('kuadra-demo'));
    const texto = (v) => {
      if (ArrayBuffer.isView(v)) return new TextDecoder().decode(v);
      if (v && typeof v === 'object') return Object.values(v).map(texto).join('|');
      return String(v);
    };
    let todo = '';
    let filas = 0;
    for (const tabla of idb.objectStoreNames) {
      const datos = await pedir(idb.transaction(tabla).objectStore(tabla).getAll());
      filas += datos.length;
      todo += texto(datos);
    }
    idb.close();
    return { todo, filas };
  });
  assert.ok(guardado.filas > 100, `filas guardadas: ${guardado.filas}`);
  for (const nombre of [nombreCobrado, 'Cliente Prueba E2E']) {
    assert.ok(!guardado.todo.includes(nombre), `"${nombre}" quedó en claro en IndexedDB`);
  }
  await tecleaPin(pagina, '123456');
  await irA(pagina, 'Ruta');
  await pagina.locator('ul.ruta > li').first().waitFor();
  assert.equal(await pendientes(pagina), 9);
  assert.equal(await pagina.getByText(/Cobrado hoy/).innerText(), cobradoAntes);
  ok('bloqueada, IndexedDB no contiene nombres de clientes; al desbloquear los cobros siguen ahí');

  // ------------------------------------------- volver la señal
  await contexto.setOffline(false);
  await pagina.getByText('Todo enviado').first().waitFor({ timeout: 20000 });
  const resumen = await pagina.evaluate(() => window.__kuadraDemo.resumen());
  assert.equal(resumen.pagos.length, 6);
  for (const p of resumen.pagos)
    assert.equal(p.intentos, 1, `pago ${p.id} llegó ${p.intentos} veces`);
  assert.equal(resumen.gastos, 1);
  assert.equal(resumen.novedades, 1);
  assert.equal(resumen.clientes, 1);
  for (const [clave, veces] of Object.entries(resumen.intentos)) {
    assert.equal(veces, 1, `${clave} llegó ${veces} veces`);
  }
  const grupos = await pagina.evaluate(() =>
    window.__kuadraDemo.recibidos.pagos.map((p) => p.grupo_pago_id),
  );
  assert.equal(new Set(grupos).size, 5, 'efectivo x3 + digital + mixto = 5 grupos');
  ok(
    'al volver la señal el servidor recibió cada registro exactamente una vez (6 pagos, gasto, novedad, cliente)',
  );

  // Deshacer un cobro ya enviado (anular_pago con motivo)
  await irA(pagina, 'Cobros');
  await pagina.getByRole('heading', { level: 2, name: 'Cobros de hoy' }).waitFor();
  await sinDesbordamiento(pagina, 'cobros 390');
  await pagina
    .getByRole('button', { name: /^Deshacer cobro de/ })
    .first()
    .click();
  hoja = pagina.getByRole('dialog');
  await hoja.getByLabel('Motivo').selectOption('Monto equivocado');
  await hoja.getByRole('button', { name: 'Sí, deshacer' }).click();
  await hoja.waitFor({ state: 'detached' });
  const rpc = await pagina.evaluate(() =>
    window.__kuadraDemo.rpcLlamadas.filter((l) => l.nombre === 'anular_pago'),
  );
  // El cobro más reciente es el mixto: se anulan sus dos partes con el mismo motivo.
  assert.equal(rpc.length, 2);
  assert.ok(rpc.every((l) => l.args.p_motivo === 'Monto equivocado'));
  ok('deshacer un cobro ya enviado llama anular_pago con motivo');

  // ------------------------------------------- referencia duplicada
  await irA(pagina, 'Ruta');
  await pagina
    .getByRole('button', { name: /^Cobrar a/ })
    .first()
    .click();
  hoja = pagina.getByRole('dialog');
  await hoja.getByRole('button', { name: 'Digital', exact: true }).click();
  await hoja.getByRole('radio', { name: /Cuenta del negocio/ }).check();
  await hoja.getByLabel('Banco o billetera').selectOption('Nequi');
  await hoja.getByLabel('Referencia del pago').fill('DUP-100');
  await hoja.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await hoja.getByRole('heading', { name: 'Cobro registrado' }).waitFor();
  await hoja.getByRole('button', { name: 'Listo', exact: true }).click();
  await pagina.getByRole('button', { name: 'Sincronizar' }).click();
  await pagina.getByRole('link', { name: /1 rechazado/ }).waitFor();
  await pagina.getByRole('link', { name: /1 rechazado/ }).click();
  await pagina.getByText('Referencia ya registrada').first().waitFor();
  await pagina.getByRole('button', { name: 'Entendido' }).click();
  await pagina.getByText('Registros rechazados').waitFor({ state: 'detached' });
  ok('referencia duplicada: aviso "Referencia ya registrada" y no se reintenta');

  // ------------------------------------------- sin desbordamiento en PC
  await pagina.setViewportSize({ width: 1366, height: 800 });
  const lateral = pagina.getByRole('navigation', { name: 'Principal' }).getByRole('link');
  await lateral.nth(9).waitFor();
  assert.equal(await lateral.count(), 10);
  for (const ruta of ['/', '/cobros', '/clientes', '/gastos', '/mas']) {
    await pagina.evaluate((r) => {
      window.history.pushState({}, '', r);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, ruta);
    await pagina.locator('main h1').first().waitFor();
    await sinDesbordamiento(pagina, `${ruta} 1366`);
  }
  await pagina.evaluate(() => {
    window.history.pushState({}, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await pagina
    .getByRole('button', { name: /^Cobrar a/ })
    .first()
    .click();
  const caja = await pagina.getByRole('dialog').boundingBox();
  assert.ok(
    caja &&
      caja.x >= 0 &&
      caja.x + caja.width <= 1366 &&
      caja.y >= 0 &&
      caja.y + caja.height <= 800,
  );
  await sinDesbordamiento(pagina, 'hoja 1366');
  await pagina.keyboard.press('Escape');
  ok('escritorio 1366x800: 10 destinos, páginas y hoja de cobro sin desbordamiento');

  // ------------------------------------------- etapa 4: bandeja de verificación
  {
    const oficina = await navegador.newContext({ viewport: { width: 1366, height: 800 } });
    const p = await abrirDemo(oficina);
    await entrarConDemo(p);
    await p
      .getByRole('navigation', { name: 'Principal' })
      .getByRole('link', { name: 'Verificación' })
      .click();
    const bandeja = p.getByTestId('bandeja');
    await bandeja.getByRole('img', { name: /Comprobante del pago de/ }).waitFor();
    const contador = p.locator('.bandeja__contador');
    const quedan = async () => Number(/\d+/.exec(await contador.innerText())[0]);
    const inicial = await quedan();
    assert.ok(inicial >= 36, `pendientes: ${inicial}`);
    await sinDesbordamiento(p, 'bandeja 1366');
    const foto = await p.locator('.bandeja__foto').boundingBox();
    const datos = await p.locator('.bandeja__datos').boundingBox();
    assert.ok(Math.abs(foto.width - datos.width) <= 2 && datos.x > foto.x, 'vista dividida 50/50');

    // 30 comprobantes solo con teclado.
    const inicio = Date.now();
    for (let i = 1; i <= 30; i += 1) {
      await p.keyboard.press('a');
      await p.getByText(`Quedan ${inicial - i}`, { exact: true }).waitFor();
    }
    const segundos = (Date.now() - inicio) / 1000;
    assert.ok(segundos < 60, `30 comprobantes en ${segundos} s`);
    ok(`30 comprobantes aprobados solo con teclado en ${segundos.toFixed(1)} s (< 60 s)`);

    const verificadas = () =>
      p.evaluate(() =>
        window.__kuadraDemo.rpcLlamadas.filter((l) => l.nombre === 'verificar_pago'),
      );
    await p
      .getByRole('heading', { name: /Por enviar/ })
      .waitFor({ state: 'detached', timeout: 20000 });
    assert.equal((await verificadas()).length, 30);
    ok('las 30 decisiones se envían después del plazo de 5 s, una vez cada una');

    // Rechazo con motivo: el saldo del cliente vuelve a subir exactamente el monto.
    const ir = (ruta) =>
      p.evaluate((r) => {
        window.history.pushState({}, '', r);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, ruta);
    const saldo = async () => {
      const txt = await p.getByText(/^Saldo \$/).innerText();
      return Number(/Saldo \$\s*([\d.]+)/.exec(txt)[1].replaceAll('.', ''));
    };
    const ficha = await bandeja
      .getByRole('heading', { level: 2 })
      .getByRole('link')
      .getAttribute('href');
    const monto = Number((await bandeja.locator('.cobro__monto').innerText()).replace(/\D/g, ''));
    await ir(ficha);
    const antes = await saldo();
    await ir('/verificacion');
    await bandeja.waitFor();
    const rechazado = await bandeja.getAttribute('data-pago');
    await p.keyboard.press('r');
    await p.getByRole('dialog').waitFor();
    await p.keyboard.press('1');
    await p.getByRole('heading', { name: /Por enviar/ }).waitFor();
    await p
      .getByRole('heading', { name: /Por enviar/ })
      .waitFor({ state: 'detached', timeout: 20000 });
    const ultima = (await verificadas()).at(-1);
    assert.deepEqual(ultima.args, {
      p_pago_id: rechazado,
      p_aprobar: false,
      p_motivo: 'No ingresó al banco',
    });
    await ir(ficha);
    await p.getByText(`Saldo $ ${(antes + monto).toLocaleString('es-CO')}`).waitFor();
    ok(`rechazo con motivo: el saldo pasa de ${antes} a ${antes + monto}`);
    await ir('/cobros');
    await p.getByText(/Motivo: No ingresó al banco/).waitFor();
    ok('el rechazo se avisa en Cobros con el motivo y el saldo');

    // Deshacer antes de que se envíe.
    await ir('/verificacion');
    await bandeja.waitFor();
    const n = await quedan();
    const actual = await bandeja.getAttribute('data-pago');
    await p.keyboard.press('a');
    await p.getByText(`Quedan ${n - 1}`, { exact: true }).waitFor();
    await p.keyboard.press('z');
    await p.getByText(`Quedan ${n}`, { exact: true }).waitFor();
    assert.equal(await bandeja.getAttribute('data-pago'), actual);
    await p.waitForTimeout(5800);
    assert.ok((await verificadas()).every((l) => l.args.p_pago_id !== actual));
    ok('Z deshace la última decisión y no llega al servidor');
    await oficina.close();

    const movil = await navegador.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    const m = await abrirDemo(movil);
    await entrarConDemo(m);
    await irA(m, 'Más');
    await m.getByRole('link', { name: /Verificación/ }).click();
    await m.getByTestId('bandeja').waitFor();
    await sinDesbordamiento(m, 'bandeja 390');
    for (const nombre of [/^Aprobar/, /^Rechazar/, 'Acercar', 'Girar']) {
      const c = await m.getByRole('button', { name: nombre }).boundingBox();
      assert.ok(c && c.height >= 48, `${nombre}: ${c?.height}px`);
    }
    ok('bandeja móvil 390x844: apilada, sin desbordamiento, botones >= 48 px');
    await movil.close();
  }

  await e2eVoz(navegador, ok, sinDesbordamiento);
  await e2eCaja(navegador, ok, sinDesbordamiento);
  await e2eMapa(navegador, ok, sinDesbordamiento);
  await e2eReportes(navegador, ok, sinDesbordamiento);
  await e2eConfiguracion(navegador, ok, sinDesbordamiento);
  await e2ePlan(navegador, ok, sinDesbordamiento);
  await e2eSoporte(navegador, ok, sinDesbordamiento);
  await e2ePin(navegador, ok, sinDesbordamiento);
  await e2eBienvenida(navegador, ok, sinDesbordamiento);
  await e2eDemo(navegador, ok, sinDesbordamiento);
  await e2eAyuda(navegador, ok, sinDesbordamiento);

  // Manifiesto instalable
  const manifiesto = await (await fetch(`${URL_BASE}/manifest.webmanifest`)).json();
  assert.equal(manifiesto.name, 'Kuadra de PascalIA');
  assert.equal(manifiesto.lang, 'es-CO');
  ok('manifiesto de la PWA');
} catch (e) {
  fallo = true;
  console.error('FALLO:', e.stack ?? e.message);
} finally {
  await navegador.close();
  servidor.kill();
}
process.exit(fallo ? 1 : 0);
