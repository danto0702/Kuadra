// Utilidades compartidas por e2e y capturas: servidor de vista previa y navegador.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
// Playwright viene preinstalado en el entorno (no se descarga ningún navegador).
export const { chromium } = require('playwright');

export const RAIZ_WEB = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PUERTO = Number(process.env.E2E_PUERTO ?? 4173);
export const URL_BASE = `http://localhost:${PUERTO}`;
export const RUTA_CHROMIUM = process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';

export async function iniciarServidor() {
  const hijo = spawn(
    process.execPath,
    [
      join(RAIZ_WEB, '..', '..', 'node_modules', 'vite', 'bin', 'vite.js'),
      'preview',
      '--port',
      String(PUERTO),
      '--strictPort',
    ],
    { cwd: RAIZ_WEB, stdio: 'ignore' },
  );
  for (let i = 0; i < 100; i += 1) {
    try {
      const r = await fetch(URL_BASE);
      if (r.ok) return hijo;
    } catch {
      /* aún no responde */
    }
    await new Promise((res) => setTimeout(res, 200));
  }
  hijo.kill();
  throw new Error('El servidor de vista previa no arrancó. ¿Corriste "npm run build"?');
}

export function abrirNavegador() {
  return chromium.launch({
    executablePath: RUTA_CHROMIUM,
    args: ['--no-sandbox'],
  });
}

/** Pantalla de acceso -> usuario `demo` + PIN con el teclado propio -> ruta. */
export async function entrarConDemo(pagina) {
  await pagina.getByLabel('Usuario').fill('demo');
  for (const d of '123456') {
    await pagina.getByRole('button', { name: d, exact: true }).click();
  }
  await pagina.getByRole('checkbox', { name: /Acepto los/ }).check();
  await pagina.getByRole('checkbox', { name: /mayor de 18/ }).check();
  await pagina.getByRole('button', { name: 'Entrar', exact: true }).click();
  await pagina.locator('ul.ruta > li').first().waitFor({ timeout: 15000 });
}

export async function tecleaPin(pagina, pin) {
  for (const d of pin) {
    await pagina.getByRole('button', { name: d, exact: true }).click();
  }
}

/** Abre la app en modo demostración y espera a que el service worker controle la página. */
export async function abrirDemo(contexto, opciones = '') {
  const pagina = await contexto.newPage();
  // Con el rol en la dirección, el perfil es fijo y se entra por la pantalla de acceso.
  const rol = opciones.includes('rol=') ? '' : '&rol=admin';
  await pagina.goto(`${URL_BASE}/?demo=1${rol}${opciones}`);
  await pagina.evaluate(() => navigator.serviceWorker.ready);
  await pagina.reload();
  await pagina.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await pagina.getByRole('heading', { name: 'Entra a tu ruta' }).waitFor();
  return pagina;
}
