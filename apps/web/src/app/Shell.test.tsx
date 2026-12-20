import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

function montar(ruta = '/') {
  return render(
    <MemoryRouter initialEntries={[ruta]}>
      <App />
    </MemoryRouter>,
  );
}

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
  it('muestra 4 destinos y marca la ruta actual', () => {
    montar('/');
    const nav = screen.getByRole('navigation', { name: 'Principal' });
    const enlaces = within(nav).getAllByRole('link');
    expect(enlaces.map((e) => e.textContent)).toEqual(['Ruta', 'Cobros', 'Caja', 'Más']);
    expect(within(nav).getByRole('link', { name: 'Ruta' })).toHaveAttribute('aria-current', 'page');
  });

  it('navega a Caja y actualiza aria-current y el título', async () => {
    montar('/');
    await userEvent.click(screen.getByRole('link', { name: 'Caja' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Caja' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Caja' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Ruta' })).not.toHaveAttribute('aria-current');
    expect(screen.getByText('Disponible en la etapa 5')).toBeInTheDocument();
  });

  it('ofrece saltar al contenido', () => {
    montar('/');
    expect(screen.getByRole('link', { name: 'Saltar al contenido' })).toHaveAttribute(
      'href',
      '#contenido',
    );
  });

  it('la ruta muestra el banner ficticio y el botón Cobrar deshabilitado', () => {
    montar('/');
    expect(screen.getByText('Datos de demostración ficticios')).toBeInTheDocument();
    const botones = screen.getAllByRole('button', { name: /^Cobrar a/ });
    expect(botones).toHaveLength(5);
    botones.forEach((b) => expect(b).toBeDisabled());
  });

  it('Más enlaza a las secciones secundarias', () => {
    montar('/mas');
    expect(screen.getByRole('link', { name: /Clientes/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Términos' })).toHaveAttribute('rel', 'noopener');
  });
});

describe('Shell en escritorio', () => {
  it('muestra 8 destinos en la barra lateral', () => {
    simularEscritorio(true);
    montar('/');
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
      'Verificación',
      'Reportes',
      'Configuración',
      'Más',
    ]);
  });
});

describe('Tema', () => {
  it('cambia a sol y se persiste', async () => {
    montar('/mas');
    await userEvent.click(screen.getByRole('radio', { name: /Sol/ }));
    expect(document.documentElement.dataset.tema).toBe('sol');
    expect(localStorage.getItem('kuadra.tema')).toBe('sol');
    await userEvent.click(screen.getByRole('radio', { name: 'Normal' }));
    expect(document.documentElement.dataset.tema).toBeUndefined();
  });
});
