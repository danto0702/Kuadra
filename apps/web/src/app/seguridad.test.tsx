/** Cambiar mi PIN y reconectar, desde la pantalla. */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiSimulada } from '../datos/apiSimulada';
import { dbSinLlave } from '../datos/pruebas';
import { montarConSesion, teclearPin } from '../test/montar';
import { App } from './App';
import { ProveedorApp } from './contexto';

const abrirCambio = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Cambiar mi PIN' }));
  return screen.getByRole('dialog', { name: 'Cambiar mi PIN' });
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Más: Cambiar mi PIN', () => {
  it('cambia el PIN por pasos y el teléfono abre con el nuevo', async () => {
    const { db } = await montarConSesion('/mas');
    const hoja = await abrirCambio();
    await teclearPin('123456');
    await within(hoja).findByText('PIN nuevo');
    await teclearPin('654321');
    expect(await within(hoja).findByRole('alert')).toHaveTextContent('números seguidos');
    await teclearPin('482913');
    await within(hoja).findByText('Repite el PIN nuevo');
    await teclearPin('482913');
    expect(await within(hoja).findByText(/PIN cambiado/, {}, { timeout: 5000 })).toBeVisible();
    await userEvent.click(within(hoja).getByRole('button', { name: 'Entendido' }));
    await userEvent.click(screen.getByRole('button', { name: 'Bloquear ahora' }));
    await screen.findByRole('heading', { name: /Hola/ });
    await teclearPin('482913');
    await screen.findByRole('navigation', { name: 'Principal' }, { timeout: 5000 });
    // Nada se guardó con el PIN.
    expect(JSON.stringify([await db.sesion.toArray(), { ...localStorage }])).not.toContain(
      '482913',
    );
  });

  it('al tercer «PIN actual» equivocado bloquea la app', async () => {
    await montarConSesion('/mas');
    await abrirCambio();
    for (let i = 0; i < 3; i += 1) {
      await teclearPin('000000');
      if (i < 2) await screen.findByText('Ese no es tu PIN actual.');
    }
    expect(await screen.findByRole('heading', { name: /Hola/ })).toBeInTheDocument();
  });

  it('sin señal, con cuenta de usuario, el botón está deshabilitado y dice por qué', async () => {
    await montarConSesion('/mas');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    expect(await screen.findByText(/Para cambiar tu PIN necesitas conexión/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Cambiar mi PIN' })).toBeDisabled();
  });

  it('en la demostración abierta explica que no aplica y no cambia nada', async () => {
    const api = new ApiSimulada({ clientes: 12 });
    const cambiar = vi.spyOn(api.admin, 'usuarios');
    render(
      <ProveedorApp
        entorno={{ db: dbSinLlave(), api, demo: true, prepararDemo: (p) => api.usarPerfil(p) }}
      >
        <MemoryRouter initialEntries={['/mas']}>
          <App />
        </MemoryRouter>
      </ProveedorApp>,
    );
    await userEvent.click(await screen.findByRole('button', { name: /^Cobrador/ }));
    const saltar = await screen.findByRole('button', { name: /Saltar|Cerrar tutorial|Omitir/ });
    await userEvent.click(saltar);
    const hoja = await abrirCambio();
    expect(within(hoja).getByText(/En la demostración no aplica/)).toBeVisible();
    expect(cambiar).not.toHaveBeenCalled();
  });
});

describe('aviso para reconectar', () => {
  it('aparece cuando muere la sesión y se quita al entrar con el PIN nuevo', async () => {
    const { api, db } = await montarConSesion('/mas');
    api.administradorCambiaPin('482913');
    await userEvent.click(screen.getByRole('button', { name: 'Sincronizar ahora' }));
    const aviso = await screen.findByTestId('aviso-reconectar');
    expect(aviso).toHaveTextContent('Vuelve a conectar tu cuenta para enviar tus registros');
    expect(screen.getByRole('button', { name: 'Cambiar mi PIN' })).toBeDisabled();
    expect(await db.clientes.count()).toBeGreaterThan(0);

    await userEvent.click(within(aviso).getByRole('button', { name: 'Reconectar' }));
    await screen.findByText('Si tu administrador te lo cambió, escribe el nuevo.');
    await teclearPin('482913');
    expect(
      await screen.findByText(/sigue abriendo con tu PIN anterior/, {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(screen.queryByTestId('aviso-reconectar')).not.toBeInTheDocument();
  });

  it('al desbloquear con la sesión muerta abre igual y pide reconectar', async () => {
    const { api } = await montarConSesion('/mas');
    await userEvent.click(screen.getByRole('button', { name: 'Bloquear ahora' }));
    await screen.findByRole('heading', { name: /Hola/ });
    api.administradorCambiaPin('482913');
    await teclearPin('123456');
    expect(await screen.findByTestId('aviso-reconectar', {}, { timeout: 5000 })).toBeVisible();
  });

  it('si revocaron las sesiones, al desbloquear borra como antes', async () => {
    const { api, db } = await montarConSesion('/mas');
    await userEvent.click(screen.getByRole('button', { name: 'Bloquear ahora' }));
    await screen.findByRole('heading', { name: /Hola/ });
    await new Promise((r) => setTimeout(r, 5));
    api.revocarSesion();
    await teclearPin('123456');
    expect(
      await screen.findByText(/Por seguridad borramos los datos/, {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(await db.sesion.count()).toBe(0);
  });
});
