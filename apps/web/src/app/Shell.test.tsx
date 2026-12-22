import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { montarConSesion } from '../test/montar';

function simularEscritorio(activo: boolean) {
  vi.stubGlobal('matchMedia', (consulta: string) => ({
    matches: activo,
    media: consulta,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Shell en móvil', () => {
  it('muestra 4 destinos y marca la ruta actual', async () => {
    await montarConSesion('/');
    const nav = screen.getByRole('navigation', { name: 'Principal' });
    const enlaces = within(nav).getAllByRole('link');
    expect(enlaces.map((e) => e.textContent)).toEqual(['Ruta', 'Cobros', 'Caja', 'Más']);
    expect(within(nav).getByRole('link', { name: 'Ruta' })).toHaveAttribute('aria-current', 'page');
  });

  it('navega a Caja y actualiza aria-current y el título', async () => {
    await montarConSesion('/');
    await userEvent.click(screen.getByRole('link', { name: 'Caja' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Caja' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Caja' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Ruta' })).not.toHaveAttribute('aria-current');
    expect(await screen.findByRole('list', { name: 'Cajas por ruta' })).toBeInTheDocument();
  });

  it('ofrece saltar al contenido', async () => {
    await montarConSesion('/');
    expect(screen.getByRole('link', { name: 'Saltar al contenido' })).toHaveAttribute(
      'href',
      '#contenido',
    );
  });

  it('la ruta muestra el aviso ficticio y botones Cobrar habilitados', async () => {
    await montarConSesion('/');
    expect(screen.getByText('Datos de demostración ficticios')).toBeInTheDocument();
    const botones = await screen.findAllByRole('button', { name: /^Cobrar a/ });
    expect(botones.length).toBeGreaterThan(0);
    botones.forEach((b) => expect(b).toBeEnabled());
  });

  it('Más enlaza a las secciones secundarias', async () => {
    await montarConSesion('/mas');
    expect(screen.getByRole('link', { name: /Clientes/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Términos' })).toHaveAttribute('rel', 'noopener');
    expect(
      screen.getByRole('button', { name: 'Cerrar sesión y borrar datos de este teléfono' }),
    ).toBeInTheDocument();
  });
});

describe('Shell en escritorio', () => {
  it('muestra 10 destinos en la barra lateral', async () => {
    simularEscritorio(true);
    await montarConSesion('/');
    const nav = screen.getByRole('navigation', { name: 'Principal' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((e) => e.textContent),
    ).toEqual([
      'Ruta',
      'Cobros',
      'Caja',
      'Clientes',
      'Mapa',
      'Gastos',
      'Verificación',
      'Reportes',
      'Configuración',
      'Más',
    ]);
  });
});

describe('Tema', () => {
  it('cambia a sol y se persiste', async () => {
    await montarConSesion('/mas');
    await userEvent.click(screen.getByRole('radio', { name: /Sol/ }));
    expect(document.documentElement.dataset.tema).toBe('sol');
    expect(localStorage.getItem('kuadra.tema')).toBe('sol');
    await userEvent.click(screen.getByRole('radio', { name: 'Normal' }));
    expect(document.documentElement.dataset.tema).toBeUndefined();
  });
});
