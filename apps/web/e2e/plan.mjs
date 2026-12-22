// Etapa 8: Mi plan, solo lectura, panel de plataforma y varios créditos, en móvil y PC.
// CAPTURAS=1 guarda las pantallas en docs/capturas.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { abrirDemo, entrarConDemo, RAIZ_WEB, tecleaPin, URL_BASE } from './comun.mjs';

async function captura(pagina, nombre) {
  if (process.env.CAPTURAS !== '1') return;
  // El aviso de cookies y las barras fijas taparían el contenido en una captura de página completa.
  const cookies = pagina.getByRole('button', { name: 'Solo necesarias' });
  if (await cookies.isVisible()) await cookies.click();
  const estilo = await pagina.addStyleTag({
    content: '.superior, .barra-inferior, .hoja__acciones--fija { position: static !important; }',
  });
  await pagina.screenshot({
    path: join(RAIZ_WEB, '..', '..', 'docs', 'capturas', `etapa8-${nombre}.png`),
    fullPage: true,
  });
  await estilo.evaluate((e) => e.remove());
}

/** Sin desborde al ancho actual y a 320 px, y controles de al menos 48 px. */
async function revisar(pagina, donde, sinDesbordamiento) {
  const tamano = pagina.viewportSize();
  await sinDesbordamiento(pagina, donde);
  const chicos = await pagina.evaluate(() =>
    [
      ...document.querySelectorAll(
        'button, a.boton, select, input:not([type=radio],[type=checkbox])',
      ),
    ]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.height < 47.5;
      })
      .map((e) => `${e.tagName} ${e.textContent || e.getAttribute('aria-label')}`),
  );
  assert.deepEqual(chicos, [], `${donde}: controles de menos de 48 px`);
  await pagina.setViewportSize({ width: 320, height: tamano.height });
  // Al pasar de PC a 320 px la navegación se vuelve a dibujar.
  await pagina.waitForTimeout(300);
  await sinDesbordamiento(pagina, `${donde} 320`);
  await pagina.setViewportSize(tamano);
}

/** Navega dentro de la app sin recargar (la demo vive en memoria). */
async function ir(pagina, ruta) {
  await pagina.evaluate((r) => {
    window.history.pushState({}, '', r);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, ruta);
}

async function teclear(hoja, numero) {
  for (const d of String(numero)) {
    await hoja.getByRole('button', { name: d, exact: true }).click();
  }
  await hoja.getByRole('button', { name: 'Listo', exact: true }).click();
}

async function miPlan(pagina, sufijo, ok, sinDesbordamiento) {
  const nav = pagina.getByRole('navigation', { name: 'Principal' });
  if (sufijo === 'movil') {
    await nav.getByRole('link', { name: 'Más', exact: true }).click();
  } else {
    await nav.getByRole('link', { name: 'Configuración', exact: true }).click();
  }
  await pagina
    .getByRole('link', { name: /Mi plan/ })
    .first()
    .click();
  await pagina.getByTestId('plan-estado').waitFor();
  await pagina.getByTestId('total-plan').waitFor();
  assert.equal(await pagina.getByText(/Wompi/i).count(), 0);
  await revisar(pagina, `mi plan ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `plan-${sufijo}`);
  await pagina.getByLabel('Medio de pago').selectOption('Nequi');
  await pagina.getByLabel('Referencia del pago').fill(`E2E-${sufijo}`);
  await pagina.getByRole('button', { name: 'Reportar pago' }).click();
  await pagina.getByTestId('pago-pendiente').waitFor();
  await revisar(pagina, `mi plan con pago ${sufijo}`, sinDesbordamiento);
  ok(`Mi plan (${sufijo}): estado, precio y pago reportado que queda pendiente`);
}

async function pausaYSoloLectura(navegador, ventana, sufijo, ok, sinDesbordamiento) {
  const ctx = await navegador.newContext({ viewport: ventana });
  const pagina = await abrirDemo(ctx);
  await entrarConDemo(pagina);
  // Sin señal el teléfono no sabe que venció: deja cobrar.
  await ctx.setOffline(true);
  await pagina
    .getByRole('button', { name: /^Cobrar a/ })
    .first()
    .click();
  const hoja = pagina.getByRole('dialog');
  await hoja.getByRole('button', { name: 'Efectivo', exact: true }).click();
  await hoja.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await hoja.getByRole('button', { name: 'Listo', exact: true }).click();
  await pagina.evaluate(() => window.__kuadraDemo.suscripcion.poner('solo_lectura'));
  await ctx.setOffline(false);
  const aviso = pagina.getByTestId('aviso-plan');
  await aviso.filter({ hasText: '1 cobro guardado' }).waitFor({ timeout: 15000 });
  assert.equal(await pagina.evaluate(() => window.__kuadraDemo.recibidos.pagos.length), 0);
  assert.equal(await aviso.getByRole('button', { name: 'Cerrar aviso' }).count(), 0);
  assert.ok(
    await pagina
      .getByRole('button', { name: /^Cobrar a/ })
      .first()
      .isDisabled(),
  );
  await revisar(pagina, `solo lectura ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `solo-lectura-${sufijo}`);
  // Al reactivar, la cola se envía sola.
  await pagina.evaluate(() => window.__kuadraDemo.suscripcion.poner('activa'));
  // Se repite el aviso de señal por si había un ciclo en curso cuando se reactivó.
  await pagina.waitForFunction(
    () => {
      if (window.__kuadraDemo.recibidos.pagos.length === 1) return true;
      window.dispatchEvent(new Event('online'));
      return false;
    },
    null,
    { timeout: 15000, polling: 500 },
  );
  await aviso.waitFor({ state: 'detached' });
  ok(`solo lectura (${sufijo}): el cobro espera en el teléfono y sale al reactivar`);
  await ctx.close();
}

async function variosCreditos(pagina, sufijo, ok, sinDesbordamiento) {
  await ir(pagina, '/');
  const enlace = pagina.locator('ul.ruta > li .ruta__enlace').first();
  await enlace.click();
  await pagina.getByRole('button', { name: 'Nuevo crédito' }).click();
  let hoja = pagina.getByRole('dialog');
  await hoja.getByTestId('ya-debe').waitFor();
  await hoja.getByLabel('Valor a prestar').fill('200000');
  await hoja.getByLabel('Cómo entregas el dinero').selectOption('transferencia');
  await hoja.getByRole('button', { name: 'Ver plan de cuotas' }).click();
  await hoja.getByRole('button', { name: 'Confirmar crédito' }).click();
  await hoja.waitFor({ state: 'detached' });
  await pagina.getByTestId('credito').nth(1).waitFor();
  await revisar(pagina, `ficha con dos créditos ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `varios-creditos-ficha-${sufijo}`);

  // Una sola transferencia repartida entre los dos.
  await pagina.getByRole('button', { name: /^Cobrar a/ }).click();
  hoja = pagina.getByRole('dialog');
  await hoja.getByRole('button', { name: 'Editar monto' }).click();
  await teclear(hoja, 150000);
  await hoja.getByRole('button', { name: 'Digital', exact: true }).click();
  await hoja.getByRole('radio', { name: /Cuenta del negocio/ }).check();
  await hoja.getByLabel('Banco o billetera').selectOption('Nequi');
  await hoja.getByLabel('Referencia del pago').fill(`DOS-${sufijo}`);
  assert.equal(await hoja.getByTestId('reparto-fila').count(), 2);
  await revisar(pagina, `cobro repartido ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `varios-creditos-cobro-${sufijo}`);
  const antes = await pagina.evaluate(() => window.__kuadraDemo.recibidos.pagos.length);
  await hoja.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await hoja.getByRole('heading', { name: 'Cobro registrado' }).waitFor();
  assert.equal(await hoja.getByTestId('reparto-hecho').locator('li').count(), 2);
  // La app envía sola cada minuto o al volver la señal: aquí se adelanta.
  await pagina.evaluate(() => window.dispatchEvent(new Event('online')));
  await hoja.getByText('Enviado al servidor.').waitFor({ timeout: 15000 });
  const enviados = await pagina.evaluate(
    (n) => window.__kuadraDemo.recibidos.pagos.slice(n),
    antes,
  );
  assert.equal(enviados.length, 2);
  assert.equal(new Set(enviados.map((p) => p.grupo_pago_id)).size, 1);
  assert.equal(new Set(enviados.map((p) => p.client_created_at)).size, 1);
  assert.equal(new Set(enviados.map((p) => p.credito_id)).size, 2);
  assert.equal(
    enviados.reduce((s, p) => s + p.monto, 0),
    150000,
  );
  await captura(pagina, `varios-creditos-recibo-${sufijo}`);
  await hoja.getByRole('button', { name: 'Deshacer', exact: true }).click();
  await hoja.getByRole('button', { name: 'Confirmar y deshacer' }).click();
  await hoja.waitFor({ state: 'detached' });

  // Renovar uno: solo se compensa su saldo. Antes, la descarga devuelve lo anulado.
  await pagina
    .getByText(/\$\s240\.000/)
    .first()
    .waitFor({ timeout: 15000 });
  const nuevo = pagina
    .getByTestId('credito')
    .filter({ has: pagina.getByRole('heading', { name: /200\.000/ }) });
  await nuevo.getByRole('button', { name: /^Renovar/ }).click();
  hoja = pagina.getByRole('dialog');
  await hoja.getByLabel('Valor a prestar').fill('400000');
  await hoja.getByLabel('Cómo entregas el dinero').selectOption('transferencia');
  await hoja.getByRole('button', { name: 'Ver plan de cuotas' }).click();
  const compensa = Number(
    (await hoja.getByTestId('saldo-compensa').innerText()).replace(/\D/g, ''),
  );
  assert.equal(compensa, 240000, `saldo que se compensa: ${compensa}`);
  await hoja.getByRole('button', { name: 'Confirmar renovación' }).click();
  await hoja.waitFor({ state: 'detached' });
  assert.equal(await pagina.getByTestId('credito').count(), 2);
  ok(`dos créditos (${sufijo}): transferencia repartida, deshacer y renovar solo uno`);
}

async function personaExistente(pagina, sufijo, ok) {
  await ir(pagina, '/configuracion/personas');
  await pagina.getByRole('button', { name: 'Nueva persona' }).click();
  const hoja = pagina.getByRole('dialog');
  await hoja.getByLabel('Nombre completo').fill('Pedro (ficticio)');
  await hoja.getByLabel('Usuario para entrar').fill('pedro.existente');
  await hoja.getByLabel('PIN de 6 dígitos').fill('246810');
  await hoja.getByRole('button', { name: 'Crear persona' }).click();
  await pagina.getByText(/ya tenía cuenta en Kuadra/).waitFor();
  ok(`persona existente (${sufijo}): se avisa que conserva su PIN`);
}

async function panel(navegador, ventana, sufijo, ok, sinDesbordamiento) {
  const ctx = await navegador.newContext({ viewport: ventana });
  const pagina = await abrirDemo(ctx, '&plataforma=1');
  await pagina.goto(`${URL_BASE}/plataforma`);
  await pagina.getByLabel('Correo').fill('admin@demo.example');
  await pagina.getByLabel('Contraseña').fill('demo-kuadra');
  await pagina.getByRole('button', { name: 'Entrar al panel' }).click();
  await pagina.getByRole('heading', { name: 'Resumen' }).waitFor();
  await pagina.getByText(/No se ven clientes, créditos/).waitFor();
  await pagina.getByRole('list', { name: 'Indicadores' }).waitFor();
  await revisar(pagina, `resumen ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `plataforma-resumen-${sufijo}`);
  const secciones = pagina.getByRole('navigation', { name: 'Secciones de la plataforma' });
  const abrir = (nombre) => secciones.getByRole('link', { name: nombre, exact: true }).click();

  await abrir('Empresas');
  const lista = pagina.getByRole('list', { name: 'Lista de empresas' });
  await lista.locator('li').first().waitFor();
  await revisar(pagina, `empresas ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `plataforma-empresas-${sufijo}`);
  await lista.getByRole('link').first().click();
  await pagina.getByRole('button', { name: 'Registrar pago' }).click();
  let hoja = pagina.getByRole('dialog');
  await hoja.getByTestId('precio-calculado').waitFor();
  await revisar(pagina, `registrar pago ${sufijo}`, sinDesbordamiento);
  await hoja.getByRole('button', { name: 'Cancelar' }).click();
  await revisar(pagina, `detalle de empresa ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `plataforma-empresa-${sufijo}`);

  for (const nombre of ['Pagos', 'Planes', 'Ajustes']) {
    await abrir(nombre);
    await pagina.getByRole('heading', { name: nombre, level: 1 }).waitFor();
    await pagina.getByText('Cargando…').waitFor({ state: 'detached' });
    await revisar(pagina, `${nombre} ${sufijo}`, sinDesbordamiento);
    await captura(pagina, `plataforma-${nombre.toLowerCase()}-${sufijo}`);
  }

  await abrir('Pagos');
  await pagina.getByRole('button', { name: /^Cerrar pago en línea de/ }).click();
  hoja = pagina.getByRole('dialog');
  await hoja.getByRole('button', { name: 'Cerrar pago' }).click();
  await hoja.getByText('Escribe la nota.').waitFor();
  await revisar(pagina, `cerrar pago en línea ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `wompi-cerrar-${sufijo}`);
  await hoja.getByLabel('Nota de cierre').fill('Devuelto en Wompi (ficticio)');
  await hoja.getByRole('button', { name: 'Cerrar pago' }).click();
  await pagina.getByText('No hay pagos por revisar.').waitFor();

  await abrir('Solicitudes');
  const generar = pagina.getByRole('button', { name: /^Generar enlace para/ });
  await generar.first().waitFor();
  await revisar(pagina, `solicitudes ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `solicitudes-${sufijo}`);
  await generar.first().click();
  hoja = pagina.getByRole('dialog');
  const enlace = await hoja.getByLabel('Enlace').inputValue();
  assert.match(enlace, /\/activar#t=.+/);
  await revisar(pagina, `enlace ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `solicitudes-enlace-${sufijo}`);
  const token = enlace.split('#t=')[1];
  const guardado = await pagina.evaluate(() =>
    JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
  );
  assert.ok(!guardado.includes(token), 'el token no se guarda');
  ok(`plataforma (${sufijo}): secciones, registrar pago y enlace que no se guarda`);
  await ctx.close();
}

/** Pago en línea simulado (`&wompi=1`): nunca se sale de la app. */
async function pagoEnLinea(navegador, ventana, sufijo, ok, sinDesbordamiento) {
  const ctx = await navegador.newContext({ viewport: ventana });
  const pagina = await abrirDemo(ctx, '&wompi=1');
  await entrarConDemo(pagina);
  await ir(pagina, '/plan');
  const boton = pagina.getByRole('button', { name: 'Pagar con tarjeta, PSE o Nequi por Wompi' });
  const aviso = pagina.getByTestId('regreso-pago');
  const pagar = async (resultado) => {
    await boton.click();
    const hoja = pagina.getByRole('dialog');
    await hoja.getByRole('button', { name: resultado }).click();
    await hoja.waitFor({ state: 'detached' });
  };
  const llegaA = async (estado) => {
    await pagina.locator(`[data-testid="regreso-pago"][data-estado="${estado}"]`).waitFor();
    await pagina.waitForFunction(() => window.location.search === '');
  };
  await boton.waitFor();
  await revisar(pagina, `pago en línea ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `wompi-plan-${sufijo}`);

  await pagar('Rechazar pago');
  await llegaA('rechazado');
  await revisar(pagina, `pago rechazado ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `wompi-rechazado-${sufijo}`);

  await pagar('Dejar pendiente');
  await llegaA('creado');
  await aviso.getByRole('button', { name: 'Revisar' }).waitFor();
  await captura(pagina, `wompi-pendiente-${sufijo}`);

  await pagar('Aprobar pago');
  await llegaA('aprobado');
  await pagina.getByTestId('plan-estado').filter({ hasText: 'Activa' }).waitFor();
  await revisar(pagina, `pago aprobado ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `wompi-aprobado-${sufijo}`);

  await pagar('Dejar por revisar');
  await llegaA('por_revisar');
  await aviso.getByText(/No pagues otra vez/).waitFor();
  assert.equal(await boton.count(), 0, 'con un pago por revisar no se ofrece pagar otra vez');
  await revisar(pagina, `pago por revisar ${sufijo}`, sinDesbordamiento);
  await captura(pagina, `wompi-por-revisar-${sufijo}`);

  // Vuelta de Wompi con la app cerrada: la dirección se conserva hasta poner el PIN.
  const referencia = `KUA-${'b'.repeat(32)}`;
  await pagina.goto(`${URL_BASE}/plan?pago=${referencia}&id=demo-1`);
  await pagina.getByText(/Escribe tu PIN/).waitFor();
  assert.ok(pagina.url().includes(`pago=${referencia}`));
  // La demostración vive en memoria: al recargar se vuelve a crear el intento.
  await pagina.evaluate((r) => window.__kuadraDemo.pagosEnLinea.sembrar(r, 'aprobado'), referencia);
  await tecleaPin(pagina, '123456');
  await llegaA('aprobado');
  await aviso.getByText(referencia).waitFor();
  await captura(pagina, `wompi-regreso-${sufijo}`);
  await aviso.getByRole('button', { name: 'Cerrar aviso' }).click();
  await aviso.waitFor({ state: 'detached' });
  ok(`pago en línea (${sufijo}): aprobado, rechazado, pendiente, por revisar y regreso bloqueado`);
  await ctx.close();
}

export async function e2ePlan(navegador, ok, sinDesbordamiento) {
  for (const [sufijo, ventana] of [
    ['movil', { width: 390, height: 844 }],
    ['pc', { width: 1366, height: 768 }],
  ]) {
    const ctx = await navegador.newContext({ viewport: ventana });
    const pagina = await abrirDemo(ctx);
    await entrarConDemo(pagina);
    await miPlan(pagina, sufijo, ok, sinDesbordamiento);
    await variosCreditos(pagina, sufijo, ok, sinDesbordamiento);
    await personaExistente(pagina, sufijo, ok);
    await ctx.close();
    await pausaYSoloLectura(navegador, ventana, sufijo, ok, sinDesbordamiento);
    await panel(navegador, ventana, sufijo, ok, sinDesbordamiento);
    await pagoEnLinea(navegador, ventana, sufijo, ok, sinDesbordamiento);
  }
}
