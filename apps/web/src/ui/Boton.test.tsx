import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Boton } from './Boton';

describe('Boton', () => {
  it('muestra el texto y es de tipo button por defecto', () => {
    render(<Boton>Cobrar</Boton>);
    const b = screen.getByRole('button', { name: 'Cobrar' });
    expect(b).toHaveAttribute('type', 'button');
    expect(b).toHaveClass('boton--primario');
  });

  it('dispara onClick', async () => {
    const alClic = vi.fn();
    render(<Boton onClick={alClic}>Guardar</Boton>);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(alClic).toHaveBeenCalledTimes(1);
  });

  it('no dispara onClick si está deshabilitado', async () => {
    const alClic = vi.fn();
    render(
      <Boton disabled onClick={alClic}>
        Cobrar
      </Boton>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cobrar' }));
    expect(alClic).not.toHaveBeenCalled();
  });

  it('en estado cargando se bloquea y avisa aria-busy', () => {
    render(<Boton cargando>Guardar</Boton>);
    const b = screen.getByRole('button');
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute('aria-busy', 'true');
  });

  it('aplica la variante', () => {
    render(<Boton variante="peligro">Anular</Boton>);
    expect(screen.getByRole('button', { name: 'Anular' })).toHaveClass('boton--peligro');
  });
});
