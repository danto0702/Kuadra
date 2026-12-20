import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { InsigniaEstado } from './InsigniaEstado';
import type { EstadoCobro } from './InsigniaEstado';

const casos: [EstadoCobro, string][] = [
  ['cobrado', 'Cobrado'],
  ['por-verificar', 'Por verificar'],
  ['mora', 'En mora'],
  ['parcial', 'Parcial'],
];

describe('InsigniaEstado', () => {
  it.each(casos)('el estado %s incluye texto visible, no solo color', (estado, texto) => {
    const { container } = render(<InsigniaEstado estado={estado} />);
    expect(screen.getByText(texto)).toBeVisible();
    expect(container.querySelector('svg')).not.toBeNull();
  });
});
