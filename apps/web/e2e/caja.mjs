// Etapa 5: jornada del cobrador, arqueo ciego y cierre por el administrador.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { abrirDemo, entrarConDemo, RAIZ_WEB, tecleaPin } from './comun.mjs';

const MOVIL = { viewport: { width: 390, height: 844 }, hasTouch: true };
const ESCRITORIO = { viewport: { width: 1366, height: 800 } };

/** Con CAPTURAS=1 guarda las capturas de la etapa 5 (no toca las de otras etapas). */
async function captura(pagina, nombre) {
  if (process.env.CAPTURAS !== '1') return;
  await pagina.screenshot({
    path: join(RAIZ_WEB, '..', '..', 'docs', 'capturas', `etapa5-${nombre}.png`),
  });
}

const irA = (pagina, enlace) =>
  pagina
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('link', { name: enlace, exact: true })
    .click();

const enPesos = async (localizador) =>
  Number((await localizador.innerText()).replace(/[^\d-]/g, ''));

async function tactiles(pagina, nombres, donde) {
  for (const name of nombres) {
    const c = await pagina.getByRole('button', { name }).first().boundingBox();
    assert.ok(c && c.height >= 48, `${donde} ${name}: ${c?.height}px`);
  }
}

export async function e2eCaja(navegador, ok, sinDesbordamiento) {
  // ---------------------------------------------------------- jornada del cobrador
  const movil = await navegador.newContext(MOVIL);
  const m = await abrirDemo(movil, '&rol=cobrador');
  await entrarConDemo(m);
  await irA(m, 'Caja');
  const esperado = m.getByTestId('esperado');
  await esperado.waitFor();
  const inicial = await enPesos(esperado);

  await irA(m, 'Ruta');
  await m
    .getByRole('button', { name: /^Cobrar a/ })
    .first()
    .click();
  const hoja = m.getByRole('dialog');
  await hoja.getByRole('button', { name: 'Efectivo', exact: true }).click();
  await hoja.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await hoja.getByRole('heading', { name: 'Cobro registrado' }).waitFor();
  await m.keyboard.press('Escape');
  await irA(m, 'Caja');
  await esperado.waitFor();
  const conCobro = await enPesos(esperado);
  assert.ok(conCobro > inicial, `el cobro no subió el esperado (${inicial} -> ${conCobro})`);

  await irA(m, 'Más');
  await m.getByRole('link', { name: /Gastos/ }).click();
  await m.getByText('Gasolina', { exact: true }).click();
  await m.getByLabel('Monto en pesos').fill('3000');
  await m.getByRole('button', { name: 'Guardar gasto' }).click();
  await m
    .getByRole('button', { name: 'Guardar gasto' })
    .and(m.locator(':not([aria-busy="true"])'))
    .waitFor();
  await irA(m, 'Caja');
  await m.waitForFunction(
    (v) =>
      document.querySelector('[data-testid="esperado"]')?.textContent.replace(/[^\d-]/g, '') === v,
    String(conCobro - 3000),
  );

  await m.getByLabel('Valor de la entrega en pesos').fill('10000');
  await m.getByRole('button', { name: 'Registrar entrega' }).click();
  await m.getByText('Por confirmar').waitFor();
  assert.equal(await enPesos(esperado), conCobro - 3000);
  await sinDesbordamiento(m, 'caja cobrador 390');
  await captura(m, 'caja-cobrador');
  ok('cobrador: cobro y gasto cambian el esperado; la entrega queda por confirmar');

  await movil.setOffline(true);
  await m.getByRole('button', { name: 'Precerrar caja' }).click();
  const precierre = m.getByRole('dialog');
  await tecleaPin(m, String(conCobro - 3000));
  await tactiles(m, ['7', 'Continuar'], 'precierre');
  await captura(m, 'precierre');
  await precierre.getByRole('button', { name: 'Continuar' }).click();
  await precierre.getByRole('button', { name: 'Confirmar precierre' }).click();
  await m.getByText(/Se enviará cuando haya señal/).waitFor();
  await sinDesbordamiento(m, 'precierre 390');
  await irA(m, 'Ruta');
  await m.getByText(/Tu caja está en precierre/).waitFor();
  assert.equal(
    await m
      .getByRole('button', { name: /^Cobrar a/ })
      .first()
      .isDisabled(),
    true,
  );
  await irA(m, 'Caja');
  await movil.setOffline(false);
  await m.getByText(/Ya se envió/).waitFor({ timeout: 20000 });
  ok('precierre sin señal: bloquea cobros, queda en cola y se envía al volver la señal');
  await movil.close();

  // ---------------------------------------------------------------- arqueo ciego
  const ciego = await navegador.newContext(MOVIL);
  const c = await abrirDemo(ciego, '&rol=cobrador&ciego=1');
  await entrarConDemo(c);
  await irA(c, 'Caja');
  await c.getByText(/Arqueo ciego/).waitFor();
  const sinEsperado = async () => {
    assert.equal(await c.getByTestId('esperado').count(), 0);
    assert.doesNotMatch(await c.locator('main').innerText(), /Efectivo esperado|Faltan|Sobran/);
  };
  await sinEsperado();
  await c.getByRole('button', { name: 'Precerrar caja' }).click();
  await tecleaPin(c, '12345');
  await c.getByRole('button', { name: 'Continuar' }).click();
  await c.getByRole('button', { name: 'Confirmar precierre' }).click();
  await c.getByText(/Ya se envió/).waitFor({ timeout: 20000 });
  await sinEsperado();
  ok('arqueo ciego: el cobrador no ve el esperado ni antes ni después del precierre');
  await ciego.close();

  // -------------------------------------------------- cierre por el administrador
  const oficina = await navegador.newContext(ESCRITORIO);
  const p = await abrirDemo(oficina);
  await entrarConDemo(p);
  await irA(p, 'Caja');
  const lista = p.getByRole('list', { name: 'Cajas por ruta' });
  await lista.waitFor();
  assert.equal(await lista.getByRole('listitem').count(), 5);
  await sinDesbordamiento(p, 'panel 1366');
  await captura(p, 'panel-cajas');

  const inicio = Date.now();
  let pasos = 0;
  const toque = async (localizador) => {
    pasos += 1;
    await localizador.click();
  };
  await toque(p.getByRole('button', { name: 'Ver caja de Ruta Norte (ficticia)' }));
  await p.getByLabel('Efectivo recibido en pesos').waitFor();
  await toque(p.getByLabel('Descontar al cobrador'));
  await sinDesbordamiento(p, 'detalle 1366');
  await captura(p, 'cierre-faltante');
  await toque(p.getByRole('button', { name: 'Cerrar caja', exact: true }));
  await toque(p.getByRole('button', { name: 'Sí, cerrar' }));
  await p.getByRole('heading', { name: 'Caja cerrada' }).waitFor();
  const segundos = (Date.now() - inicio) / 1000;
  assert.ok(pasos <= 5, `el cierre tomó ${pasos} pasos`);
  ok(`cierre con faltante y descuento: ${pasos} pasos, ${segundos.toFixed(1)} s automatizados`);

  await p.getByRole('button', { name: 'Volver al panel' }).click();
  await p.getByText('Ver movimientos de Laura Prueba (ficticia)').click();
  await p.getByText(/Faltante en arqueo · Faltante en el arqueo/).waitFor();
  await p.getByRole('button', { name: 'Ver caja de Ruta Sur (ficticia)' }).click();
  await p.getByRole('button', { name: 'Ver recibo' }).click();
  await p.getByRole('dialog').getByRole('img').waitFor();
  await p.keyboard.press('Escape');
  assert.equal(
    await p.getByRole('button', { name: 'Cerrar caja', exact: true }).isDisabled(),
    true,
  );
  await p.getByRole('button', { name: 'Aprobar gasto' }).click();
  await p.getByRole('button', { name: 'La recibí', exact: true }).click();
  await p.getByText('No hay nada pendiente.').waitFor();
  ok('cargo en la cuenta del cobrador; pendientes resueltos habilitan el cierre');
  await oficina.close();

  const revision = await navegador.newContext(ESCRITORIO);
  const v = await abrirDemo(revision);
  await entrarConDemo(v);
  await irA(v, 'Verificación');
  await v.getByTestId('bandeja').waitFor();
  // El segundo comprobante entró a la cuenta del cobrador y su caja ya cerró.
  await v.keyboard.press('j');
  await v.keyboard.press('r');
  const hojaRechazo = v.getByRole('dialog');
  await hojaRechazo.getByText(/Se propone un reintegro de/).waitFor();
  await sinDesbordamiento(v, 'reintegro 1366');
  await captura(v, 'rechazo-reintegro');
  await hojaRechazo.getByRole('button', { name: /No ingresó al banco/ }).click();
  await v.getByText(/reintegro \$/).waitFor();
  await v.getByText(/reintegro \$/).waitFor({ state: 'detached', timeout: 20000 });
  await irA(v, 'Caja');
  await v.getByText('A su favor').waitFor();
  await v.getByText('Ver movimientos de Cobrador de demostración').click();
  await v.getByText(/Reintegro por pago rechazado · /).waitFor();
  ok('rechazo con la caja cerrada: se confirma el reintegro y queda a favor del cobrador');
  await revision.close();

  const celular = await navegador.newContext(MOVIL);
  const a = await abrirDemo(celular);
  await entrarConDemo(a);
  await irA(a, 'Caja');
  await a.getByRole('list', { name: 'Cajas por ruta' }).waitFor();
  await sinDesbordamiento(a, 'panel 390');
  await a.getByRole('button', { name: 'Ver caja de Ruta Sur (ficticia)' }).click();
  await a.getByRole('button', { name: 'Aprobar gasto' }).waitFor();
  await sinDesbordamiento(a, 'detalle 390');
  await tactiles(a, ['Aprobar gasto', /^La recibí/, 'Cerrar caja'], 'detalle 390');
  ok('administrador en 390x844: panel y detalle sin desbordamiento, botones >= 48 px');
  await celular.close();
}
