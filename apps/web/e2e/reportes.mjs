// Etapa 7: reportes, exportación (se reabren los archivos) y comprobantes en PDF.
// CAPTURAS=1 guarda las pantallas en docs/capturas; PDF_DIR=<carpeta> conserva los PDF.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { abrirDemo, entrarConDemo, RAIZ_WEB } from './comun.mjs';

const { unzipSync, strFromU8 } = createRequire(import.meta.url)('fflate');

const MOVIL = { viewport: { width: 390, height: 844 }, hasTouch: true, acceptDownloads: true };
const ESCRITORIO = { viewport: { width: 1366, height: 800 }, acceptDownloads: true };
const HOJAS = [
  'Cartera',
  'Cuotas',
  'Clientes',
  'Pagos',
  'Gastos',
  'Cierres de caja',
  'Movimientos de caja',
];

async function captura(pagina, nombre, completa = true) {
  if (process.env.CAPTURAS !== '1') return;
  // La barra inferior fija taparía el contenido en una captura de página completa.
  const estilo = await pagina.addStyleTag({
    content: completa ? '.nav--inferior,.superior,.lateral{position:static}' : ':root{}',
  });
  if (completa) await pagina.evaluate(() => window.scrollTo(0, 0));
  await pagina.screenshot({
    path: join(RAIZ_WEB, '..', '..', 'docs', 'capturas', `etapa7-${nombre}.png`),
    fullPage: completa,
  });
  await estilo.evaluate((e) => e.remove());
}

const ir = (pagina, ruta) =>
  pagina.evaluate((r) => {
    window.history.pushState({}, '', r);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, ruta);

const irMenu = (pagina, enlace) =>
  pagina
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('link', { name: enlace, exact: true })
    .click();

const pesosDe = (texto) => Number(texto.replace(/[^\d-]/g, ''));
const pesos = (n) => `$ ${n.toLocaleString('es-CO')}`;

const cifra = (pagina, nombre) =>
  pagina
    .locator('.kpi')
    .filter({ has: pagina.getByRole('heading', { name: nombre, exact: true }) })
    .locator('.kpi__valor');

/** Filas de una hoja de .xlsx como objetos { columna: valor }. */
function lectorExcel(archivo) {
  const libro = unzipSync(readFileSync(archivo));
  const xml = (n) => strFromU8(libro[n]);
  const compartidas = libro['xl/sharedStrings.xml']
    ? [...xml('xl/sharedStrings.xml').matchAll(/<si>(.*?)<\/si>/gs)].map((m) =>
        m[1].replace(/<[^>]+>/g, ''),
      )
    : [];
  const hoja = (n) =>
    [...xml(`xl/worksheets/sheet${n}.xml`).matchAll(/<row[^>]*>(.*?)<\/row>/gs)].map((fila) => {
      const celdas = {};
      for (const c of fila[1].matchAll(/<c ([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
        const col = /r="([A-Z]+)/.exec(c[1])[1];
        const v = /<v>(.*?)<\/v>/s.exec(c[2] ?? '')?.[1];
        const t = /t="(\w+)"/.exec(c[1])?.[1];
        if (t === 's') celdas[col] = compartidas[Number(v)];
        else if (t === 'inlineStr') celdas[col] = c[2].replace(/<[^>]+>/g, '');
        else if (v !== undefined) celdas[col] = Number(v);
      }
      return celdas;
    });
  const columna = (filas, titulo) => {
    const letra = Object.entries(filas[0]).find(([, v]) => v === titulo)?.[0];
    assert.ok(letra, `falta la columna ${titulo}`);
    return filas.slice(1).map((f) => f[letra]);
  };
  const nombres = [...xml('xl/workbook.xml').matchAll(/<sheet [^>]*name="([^"]+)"/g)].map(
    (m) => m[1],
  );
  return { xml, hoja, columna, nombres };
}

export async function e2eReportes(navegador, ok, sinDesbordamiento) {
  const carpeta = mkdtempSync(join(tmpdir(), 'kuadra-reportes-'));

  async function bajar(pagina, boton) {
    const [descarga] = await Promise.all([pagina.waitForEvent('download'), boton.click()]);
    const destino = join(carpeta, descarga.suggestedFilename());
    await descarga.saveAs(destino);
    return destino;
  }

  /** Texto del PDF (null si no hay pdftotext). */
  function textoPdf(archivo) {
    assert.equal(readFileSync(archivo).subarray(0, 5).toString(), '%PDF-');
    if (process.env.PDF_DIR) copyFileSync(archivo, join(process.env.PDF_DIR, basename(archivo)));
    try {
      return execFileSync('pdftotext', ['-layout', archivo, '-']).toString();
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      console.log('aviso: sin pdftotext, no se revisa el texto del PDF');
      return null;
    }
  }

  const incluye = (texto, ...partes) => {
    if (texto === null) return;
    const plano = texto.replace(/\s+/g, ' ');
    for (const p of partes) assert.ok(plano.includes(p), `el PDF no dice "${p}":\n${texto}`);
  };

  try {
    // ------------------------------------------------------------ móvil
    const movil = await navegador.newContext(MOVIL);
    const p = await abrirDemo(movil);
    await entrarConDemo(p);
    await irMenu(p, 'Más');
    await p.getByRole('link', { name: /Reportes/ }).click();
    const titulo = p.getByRole('heading', { level: 2, name: /^Periodo:/ });
    await titulo.waitFor();
    const periodo = p.getByRole('combobox', { name: 'Periodo' });
    const ruta = p.getByRole('combobox', { name: 'Ruta', exact: true });

    const a = await periodo.boundingBox();
    const b = await ruta.boundingBox();
    assert.ok(Math.abs(a.y - b.y) < 2 && a.height >= 48 && b.height >= 48, 'filtros en una fila');
    await sinDesbordamiento(p, 'reportes 390');
    await captura(p, 'reportes-movil');

    await periodo.selectOption('hoy');
    await p.getByRole('heading', { level: 2, name: /^Periodo: (?!.* a ).+$/ }).waitFor();
    await periodo.selectOption('este_mes');
    await ruta.selectOption({ label: 'Ruta Norte (ficticia)' });
    await p.locator('.rutas-tarjeta').nth(1).waitFor({ state: 'detached' });
    assert.equal(await p.locator('.rutas-tarjeta').count(), 1);
    await ruta.selectOption('');
    await p.locator('.rutas-tarjeta').nth(4).waitFor();
    await periodo.selectOption('personalizado');
    await p.getByLabel('Desde').fill('2020-01-01');
    await p.getByLabel('Hasta').fill('2020-01-10');
    await p.getByText('Sin datos').first().waitFor();
    ok('reportes móvil: filtros de periodo y ruta en una fila; sin denominador dice "Sin datos"');

    await periodo.selectOption('mes_pasado');
    await p.getByRole('heading', { level: 2, name: /Periodo: 1 .* a / }).waitFor();
    const area = p.getByRole('slider');
    await area.focus();
    await p.keyboard.press('Home');
    assert.match(await area.getAttribute('aria-valuetext'), /recaudado \$ [\d.]+, esperado/);
    await p.locator('.grafica__globo').waitFor();
    const anchos = await p
      .locator('.grafica__barra')
      .evaluateAll((l) => l.map((e) => e.getBoundingClientRect().width));
    assert.ok(anchos.length > 0 && anchos.every((w) => w <= 24.5), `columnas: ${anchos[0]}`);
    await area.tap({ position: { x: 5, y: 100 } });
    await p.locator('.grafica__globo').waitFor();
    await p.getByRole('button', { name: 'Ver como tabla' }).click();
    await p.getByRole('columnheader', { name: 'Recaudado' }).waitFor();
    await sinDesbordamiento(p, 'tabla de la serie 390');
    await p.getByRole('button', { name: 'Ver como gráfica' }).click();
    await periodo.selectOption('este_mes');
    await p.getByRole('heading', { name: 'Recaudo diario' }).waitFor();

    await p.setViewportSize({ width: 320, height: 700 });
    await sinDesbordamiento(p, 'reportes 320');
    await p.getByRole('button', { name: 'Exportar' }).click();
    await p.getByRole('dialog').waitFor();
    await sinDesbordamiento(p, 'exportar 320');
    await p.keyboard.press('Escape');
    await p.setViewportSize(MOVIL.viewport);
    await irMenu(p, 'Más');
    await p.getByRole('radio', { name: /Sol/ }).check();
    await p.getByRole('link', { name: /Reportes/ }).click();
    await titulo.waitFor();
    await irMenu(p, 'Más');
    await p.getByRole('radio', { name: 'Normal' }).check();
    ok('gráfica con teclado y toque, tabla alterna, sin desborde a 320 px');

    // ------------------------------------------------------------ PC
    const pc = await navegador.newContext(ESCRITORIO);
    const e = await abrirDemo(pc);
    await entrarConDemo(e);
    await irMenu(e, 'Reportes');
    await e.getByRole('heading', { level: 2, name: /^Periodo:/ }).waitFor();
    await sinDesbordamiento(e, 'reportes 1366');
    const tabla = e.getByRole('table', { name: 'Resultados por ruta' });
    await tabla.getByRole('button', { name: /En mora/ }).click();
    assert.equal(
      await tabla.getByRole('columnheader', { name: /En mora/ }).getAttribute('aria-sort'),
      'descending',
    );
    const moras = await tabla
      .locator('tbody tr td:last-child')
      .evaluateAll((l) => l.map((x) => Number(x.textContent.split('(')[0].replace(/\D/g, ''))));
    assert.deepEqual(
      moras,
      [...moras].sort((x, y) => y - x),
    );
    await captura(e, 'reportes-pc');
    const saldo = pesosDe(await cifra(e, 'Saldo por cobrar').innerText());
    const recaudado = pesosDe(await cifra(e, 'Recaudado').innerText());

    await e.getByRole('button', { name: 'Exportar' }).click();
    const hoja = e.getByRole('dialog');
    await hoja.getByText(/datos personales/).waitFor();
    await captura(e, 'exportar', false);

    // Excel: se reabre el archivo y se comparan totales con la pantalla.
    const xlsx = await bajar(e, hoja.getByRole('button', { name: 'Exportar todo' }));
    assert.match(xlsx, /\.xlsx$/);
    const libro = lectorExcel(xlsx);
    assert.deepEqual(libro.nombres, HOJAS);
    const saldos = libro.columna(libro.hoja(1), 'Saldo');
    assert.ok(saldos.every((v) => Number.isInteger(v)));
    assert.equal(
      saldos.reduce((s, v) => s + v, 0),
      saldo,
      'saldo en Excel = saldo en pantalla',
    );
    assert.match(libro.xml('xl/worksheets/sheet1.xml'), /state="frozen"/);
    assert.ok(
      libro.columna(libro.hoja(4), 'Fecha').every((v) => v > 40_000),
      'fechas como fecha',
    );
    ok(`Excel "Exportar todo": 7 hojas, encabezado fijo, saldo ${saldo} igual al de la pantalla`);

    // CSV: varios conjuntos en un .zip, con el mismo periodo de la pantalla.
    await hoja.getByRole('radio', { name: 'CSV' }).check();
    await hoja.getByRole('radio', { name: 'Entre dos fechas' }).check();
    const zip = await bajar(e, hoja.getByRole('button', { name: 'Exportar', exact: true }));
    assert.match(zip, /\.zip$/);
    const csv = unzipSync(readFileSync(zip));
    assert.equal(Object.keys(csv).length, 7);
    const pagos = strFromU8(csv['pagos.csv']);
    assert.equal(csv['pagos.csv'][0], 0xef, 'BOM');
    const [cabeza, ...filas] = pagos
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n')
      .map((l) => l.split(';'));
    const [iMonto, iEstado, iMetodo] = ['Monto', 'Estado', 'Método'].map((t) => cabeza.indexOf(t));
    const total = filas
      .filter((f) => f[iEstado] === 'vigente' && f[iMetodo] !== 'compensacion')
      .reduce((s, f) => s + Number(f[iMonto]), 0);
    assert.equal(total, recaudado, 'pagos del CSV = recaudado en pantalla');
    ok(`CSV en .zip: 7 archivos, pagos vigentes del periodo suman ${total}`);

    // Un solo conjunto: .csv suelto.
    for (const nombre of HOJAS.filter((h) => h !== 'Gastos')) {
      await hoja.getByRole('checkbox', { name: nombre, exact: true }).uncheck();
    }
    const suelto = await bajar(e, hoja.getByRole('button', { name: 'Exportar', exact: true }));
    assert.match(suelto, /kuadra-gastos-.*\.csv$/);

    await hoja.getByRole('radio', { name: 'PDF' }).check();
    const resumen = await bajar(e, hoja.getByRole('button', { name: 'Exportar', exact: true }));
    incluye(
      textoPdf(resumen),
      'Resumen de indicadores y cartera',
      'Cartera a la fecha de hoy',
      pesos(saldo),
    );
    ok('CSV suelto y resumen en PDF con el saldo de la cartera');
    await pc.close();

    // ------------------------------------------- comprobante sin conexión
    await irMenu(p, 'Ruta');
    await movil.setOffline(true);
    await p.getByText('Sin conexión', { exact: true }).first().waitFor();
    await p
      .getByRole('button', { name: /^Cobrar a/ })
      .first()
      .click();
    const cobro = p.getByRole('dialog');
    await cobro.getByRole('button', { name: 'Mixto', exact: true }).click();
    await cobro.getByRole('radio', { name: /Cuenta del negocio/ }).check();
    await cobro.getByLabel('Banco o billetera').selectOption('Nequi');
    await cobro.getByLabel('Referencia del pago').fill('E7-0001');
    await cobro.getByRole('button', { name: 'Confirmar', exact: true }).click();
    await cobro.getByRole('heading', { name: 'Cobro registrado' }).waitFor();
    const recibo = await bajar(p, cobro.getByRole('button', { name: 'Descargar comprobante' }));
    incluye(
      textoPdf(recibo),
      'Comprobante de pago',
      'Efectivo',
      'Digital',
      'E7-0001',
      'Por verificar',
      'Total recibido',
      'no es una factura electrónica',
      'Saldo provisional',
    );
    await cobro.getByRole('button', { name: 'Listo', exact: true }).click();
    await irMenu(p, 'Cobros');
    await p
      .getByRole('button', { name: /^Comprobante de/ })
      .first()
      .click();
    const reenvio = p.getByRole('dialog');
    await reenvio.getByRole('link', { name: /Enviar texto por WhatsApp/ }).waitFor();
    incluye(
      textoPdf(await bajar(p, reenvio.getByRole('button', { name: /Descargar/ }))),
      'E7-0001',
    );
    await p.keyboard.press('Escape');
    await irMenu(p, 'Más');
    await p.getByRole('link', { name: /Reportes/ }).click();
    await p.getByText(/Sin señal: este es el último reporte guardado/).waitFor();
    await movil.setOffline(false);
    await p.getByText(/Sin señal: este es/).waitFor({ state: 'detached' });
    ok('sin conexión: comprobante PDF (mixto) y reenvío; Reportes muestra el último guardado');

    // ------------------------------------------- paz y salvo y estado de cuenta
    await ir(p, '/clientes/0000c001-0000-4000-8000-000000000002');
    await p.getByRole('button', { name: 'Estado de cuenta y paz y salvo' }).click();
    const docs = p.getByRole('dialog');
    const paz = await bajar(p, docs.getByRole('button', { name: 'Descargar paz y salvo' }).first());
    incluye(
      textoPdf(paz),
      'Paz y salvo',
      'hace constar que Luis Pérez (documento 1000000037)',
      'pagó en su totalidad el crédito iniciado el',
      'por valor de $ 120.000',
      'con fecha del último pago el',
    );
    const cuenta = await bajar(p, docs.getByRole('button', { name: 'Descargar estado de cuenta' }));
    incluye(textoPdf(cuenta), 'Estado de cuenta', 'Luis Pérez', 'Crédito iniciado el', 'Saldo');
    ok('ficha: paz y salvo de un crédito ya pagado y estado de cuenta en PDF');
    await movil.close();

    // ------------------------------------------- cobrador sin acceso
    const campo = await navegador.newContext(MOVIL);
    const c = await abrirDemo(campo, '&rol=cobrador');
    await entrarConDemo(c);
    await irMenu(c, 'Más');
    assert.equal(await c.getByRole('link', { name: /Reportes/ }).count(), 0);
    await ir(c, '/reportes');
    await c.getByText(/solo para administradores y supervisores/).waitFor();
    assert.equal(await c.getByRole('button', { name: 'Exportar' }).count(), 0);
    ok('cobrador: sin Reportes en el menú y aviso claro al entrar por la dirección');
    await campo.close();
  } finally {
    rmSync(carpeta, { recursive: true, force: true });
  }
}
