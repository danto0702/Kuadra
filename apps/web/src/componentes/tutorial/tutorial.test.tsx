import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Rol } from '../../datos/tipos';
import { montarApp, montarConSesion, teclearPin } from '../../test/montar';
import { pasosPara } from './pasos';

beforeEach(() => localStorage.clear());

/** App real (no demostración) con la API simulada: entra con usuario y PIN. */
async function ingresar(rol: Rol, opciones: Parameters<typeof montarApp>[1] = {}) {
  const m = montarApp('/', { demo: false, ...opciones, api: { rol, ...opciones.api } });
  await userEvent.click(await screen.findByRole('button', { name: /^Cobrador/ }));
  await userEvent.type(await screen.findByLabelText('Usuario'), 'demo');
  await teclearPin('123456');
  await userEvent.click(screen.getByRole('checkbox', { name: /Acepto los/ }));
  await userEvent.click(screen.getByRole('checkbox', { name: /mayor de 18/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByRole('navigation', { name: 'Principal', hidden: true }, { timeout: 5000 });
  return m;
}

const dialogo = () => screen.queryByRole('dialog', { name: /Te damos la bienvenida/ });

async function hastaElFinal() {
  for (;;) {
    const s = screen.queryByRole('button', { name: 'Siguiente' });
    if (!s) return;
    await userEvent.click(s);
  }
}

describe('pasos por rol', () => {
  it('respetan el máximo, empiezan con el rol y no existen para bodeguero', () => {
    for (const escritorio of [false, true]) {
      expect(pasosPara('admin', escritorio).length).toBeLessThanOrEqual(8);
      expect(pasosPara('supervisor', escritorio).length).toBeLessThanOrEqual(7);
      expect(pasosPara('cobrador', escritorio).length).toBeLessThanOrEqual(7);
      expect(pasosPara('bodeguero', escritorio)).toEqual([]);
    }
    const ids = (r: Rol) => pasosPara(r, false).map((p) => p.id);
    expect(ids('admin')).toEqual(
      expect.arrayContaining(['volver', 'sin-senal', 'personas', 'configurar']),
    );
    expect(ids('supervisor')).toEqual(
      expect.arrayContaining(['ruta', 'caja', 'verificacion', 'reportes']),
    );
    expect(ids('cobrador')).toEqual(expect.arrayContaining(['ruta', 'clientes', 'gastos', 'caja']));
    expect(ids('cobrador')).not.toContain('verificacion');
  });

  it('en móvil lo secundario se señala en Más; en PC, en su enlace', () => {
    const destino = (escritorio: boolean) =>
      pasosPara('supervisor', escritorio).find((p) => p.id === 'verificacion')!;
    expect(destino(false).destino).toBe('/mas');
    expect(destino(false).parrafos[0]).toContain('«Más» → «Verificación»');
    expect(destino(true).destino).toBe('/verificacion');
    expect(destino(true).parrafos[0]).not.toContain('«Más»');
  });
});

describe('tutorial del primer ingreso', () => {
  it('se abre solo, atenúa el resto, avanza, retrocede y enfoca el título', async () => {
    await ingresar('cobrador');
    const d = await screen.findByRole('dialog');
    expect(within(d).getByText('Paso 1 de 7')).toBeInTheDocument();
    const titulo = within(d).getByRole('heading', { name: 'Te damos la bienvenida a Kuadra' });
    expect(titulo).toHaveFocus();
    expect(document.querySelector('.shell')!.closest('[inert]')).not.toBeNull();
    await userEvent.click(within(d).getByRole('button', { name: 'Siguiente' }));
    expect(within(d).getByRole('heading', { name: 'Cómo volver a entrar' })).toHaveFocus();
    await userEvent.click(within(d).getByRole('button', { name: 'Anterior' }));
    expect(within(d).getByText('Paso 1 de 7')).toBeInTheDocument();
    await hastaElFinal();
    await userEvent.click(within(d).getByRole('button', { name: 'Empezar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.querySelector('[inert]')).toBeNull();
  });

  it('solo una vez por persona y rol', async () => {
    const { db, unmount } = await ingresar('cobrador');
    await userEvent.click(await screen.findByRole('button', { name: 'Saltar tutorial' }));
    const marcas = JSON.parse(localStorage.getItem('kuadra.tutorial')!) as string[];
    expect(marcas).toHaveLength(1);
    expect(marcas[0]).toMatch(/^[0-9a-f-]{36}:cobrador$/);
    unmount();
    await db.borrarTodo();
    await ingresar('cobrador');
    expect(dialogo()).not.toBeInTheDocument();
    cleanup();
    await ingresar('supervisor');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  }, 30_000);

  it('reaparece si la app se bloquea antes de terminarlo', async () => {
    await ingresar('cobrador', { inactividadMs: 800 });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await screen.findByRole('heading', { name: /Hola/ }, { timeout: 5000 });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(localStorage.getItem('kuadra.tutorial')).toBeNull();
    await teclearPin('123456');
    expect(await screen.findByRole('dialog', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('Escape lo salta y no vuelve a marcarse como pendiente', async () => {
    await ingresar('supervisor');
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(localStorage.getItem('kuadra.tutorial')).toContain(':supervisor');
  });

  it('en la demostración no se abre solo y se repite desde Más', async () => {
    await montarConSesion('/mas');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tu perfil' })).toBeInTheDocument();
    const boton = screen.getByRole('button', { name: 'Ver tutorial' });
    await userEvent.click(boton);
    expect(dialogo()).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(boton).toHaveFocus();
    await userEvent.click(boton);
    expect(screen.getByText('Paso 1 de 8')).toBeInTheDocument();
  });

  it('el bodeguero no lo ve y su perfil lo dice con honestidad', async () => {
    await ingresar('bodeguero');
    await userEvent.click(screen.getByRole('link', { name: 'Más' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      screen.getByText('Tu perfil todavía no tiene funciones propias en Kuadra.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ver tutorial' })).not.toBeInTheDocument();
  });

  it('administrador sin ruta: el último paso lleva a crear la primera', async () => {
    await ingresar('admin', { api: { vacia: true } });
    await screen.findByRole('dialog', {}, { timeout: 5000 });
    await hastaElFinal();
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Crear mi primera ruta' }));
    expect(
      await screen.findByRole('button', { name: 'Nueva ruta' }, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('quien administra la plataforma llega a su panel desde Más; los demás no lo ven', async () => {
    const { api } = await ingresar('admin');
    await screen.findByRole('dialog', {}, { timeout: 5000 });
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('link', { name: 'Más' }));
    await screen.findByRole('button', { name: 'Ver tutorial' });
    expect(screen.queryByRole('link', { name: 'Ir al panel de plataforma' })).toBeNull();
    const rpc = api.rpc.bind(api);
    api.rpc = async (nombre, args) => (nombre === 'es_plataforma_admin' ? true : rpc(nombre, args));
    await userEvent.click(screen.getByRole('link', { name: 'Ruta' }));
    await userEvent.click(screen.getByRole('link', { name: 'Más' }));
    expect(await screen.findByRole('link', { name: 'Ir al panel de plataforma' })).toHaveAttribute(
      'href',
      '/plataforma',
    );
  });
});
