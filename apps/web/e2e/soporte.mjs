// Acceso temporal de soporte: la empresa autoriza, la plataforma entra y la empresa lo ve.
// CAPTURAS=1 (o CAPTURAS=soporte, para no regenerar las demás) guarda docs/capturas/soporte-*.png.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { abrirDemo, entrarConDemo, RAIZ_WEB } from './comun.mjs';

async function captura(pagina, nombre) {
  if (!['1', 'soporte'].includes(process.env.CAPTURAS ?? '')) return;
  const cookies = pagina.getByRole('button', { name: 'Solo necesarias' });
  if (await cookies.isVisible()) await cookies.click();
  const estilo = await pagina.addStyleTag({
    content: '.superior, .nav--inferior, .soporte__aviso { position: static !important; }',
  });
  await pagina.screenshot({
    path: join(RAIZ_WEB, '..', '..', 'docs', 'capturas', `soporte-${nombre}.png`),
    fullPage: true,
  });
  await estilo.evaluate((e) => e.remove());
}

/** Navega dentro de la app sin recargar (la demo vive en memoria). */
async function ir(pagina, ruta) {
  await pagina.evaluate((r) => {
    window.history.pushState({}, '', r);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, ruta);
}

/** Sin desborde al ancho actual, a 360 px y a 320 px; controles de al menos 48 px. */
async function revisar(pagina, donde, sinDesbordamiento) {
  const tamano = pagina.viewportSize();
  await sinDesbordamiento(pagina, donde);
  const chicos = await pagina.evaluate(() =>
    [...document.querySelectorAll('button, a.boton, select, input:not([type=checkbox])')]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.height < 47.5;
      })
      .map((e) => `${e.tagName} ${e.textContent || e.getAttribute('aria-label')}`),
  );
  assert.deepEqual(chicos, [], `${donde}: controles de menos de 48 px`);
  for (const width of [360, 320]) {
    await pagina.setViewportSize({ width, height: tamano.height });
    await pagina.waitForTimeout(300);
    await sinDesbordamiento(pagina, `${donde} ${width}`);
  }
  await pagina.setViewportSize(tamano);
  await pagina.waitForTimeout(300);
}

async function entrarAlPanel(pagina) {
  await ir(pagina, '/plataforma');
  await pagina.getByLabel('Correo').fill('admin@demo.example');
  await pagina.getByLabel('Contraseña').fill('demo-kuadra');
  await pagina.getByRole('button', { name: 'Entrar al panel' }).click();
  await pagina.getByRole('heading', { name: 'Resumen' }).waitFor();
}

export async function e2eSoporte(navegador, ok, sinDesbordamiento) {
  for (const [sufijo, ventana] of [
    ['movil', { width: 390, height: 844 }],
    ['pc', { width: 1366, height: 768 }],
  ]) {
    const ctx = await navegador.newContext({ viewport: ventana });
    const pagina = await abrirDemo(ctx, '&plataforma=1');
    await entrarConDemo(pagina);

    await ir(pagina, '/configuracion/soporte');
    await pagina.getByLabel('¿Para qué necesitas ayuda?').fill('No me cuadra un saldo (ficticio)');
    assert.equal(await pagina.getByLabel('Duración').inputValue(), '24');
    await revisar(pagina, `soporte empresa ${sufijo}`, sinDesbordamiento);
    await pagina.getByRole('button', { name: 'Autorizar acceso' }).click();
    await pagina.getByText('PascalIA no ha ingresado.').waitFor();

    await entrarAlPanel(pagina);
    await pagina.getByText('Con permiso de soporte (1)').waitFor();
    await pagina.getByRole('link', { name: /Negocio de demostración/ }).click();
    await pagina.getByRole('button', { name: 'Entrar a ver' }).click();
    const hoja = pagina.getByRole('dialog');
    await hoja.getByText(/queda registrado/).waitFor();
    await hoja.getByRole('button', { name: 'Entrar', exact: true }).click();
    await pagina.getByTestId('aviso-soporte').waitFor();
    await pagina.getByRole('heading', { name: 'Personas' }).waitFor();
    await revisar(pagina, `soporte resumen ${sufijo}`, sinDesbordamiento);
    await captura(pagina, `plataforma-${sufijo}`);

    const vistas = pagina.getByRole('group', { name: 'Vistas de soporte' });
    await vistas.getByRole('button', { name: 'Clientes' }).click();
    await pagina.getByLabel('Nombre o apodo del cliente').fill('an');
    await pagina.getByRole('button', { name: 'Buscar' }).click();
    await pagina
      .getByRole('button', { name: /^Ver ficha de/ })
      .first()
      .click();
    await pagina.getByRole('heading', { name: 'Cuotas' }).first().waitFor();
    await revisar(pagina, `soporte ficha ${sufijo}`, sinDesbordamiento);
    await vistas.getByRole('button', { name: 'Cajas' }).click();
    await pagina.getByRole('heading', { name: 'Últimas cajas' }).waitFor();
    await revisar(pagina, `soporte cajas ${sufijo}`, sinDesbordamiento);
    await vistas.getByRole('button', { name: 'Historial' }).click();
    await pagina.getByText(/PascalIA · soporte ingreso/).waitFor();
    await revisar(pagina, `soporte historial ${sufijo}`, sinDesbordamiento);
    const guardado = await pagina.evaluate(() =>
      JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
    );
    assert.ok(!guardado.includes('No me cuadra'), 'lo consultado no se guarda');

    await ir(pagina, '/configuracion/soporte');
    await pagina.getByText(/^Ingreso de PascalIA:/).waitFor();
    await revisar(pagina, `soporte con ingreso ${sufijo}`, sinDesbordamiento);
    await captura(pagina, `empresa-${sufijo}`);
    await pagina.getByRole('button', { name: 'Quitar acceso' }).click();
    await pagina.getByRole('button', { name: 'Sí, quitar acceso' }).click();
    await pagina.getByText(/Lo quitaste/).waitFor();

    await entrarAlPanel(pagina);
    await pagina
      .getByRole('navigation', { name: 'Secciones de la plataforma' })
      .getByRole('link', { name: 'Empresas', exact: true })
      .click();
    await pagina.getByRole('link', { name: /Negocio de demostración/ }).click();
    await pagina.getByText(/Configuración → Soporte/).waitFor();
    assert.equal(await pagina.getByRole('button', { name: 'Entrar a ver' }).count(), 0);
    ok(`soporte (${sufijo}): autorizar, entrar, registro a la vista de la empresa y quitar`);
    await ctx.close();
  }
}
