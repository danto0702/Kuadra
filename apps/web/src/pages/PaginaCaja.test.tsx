import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { montarConSesion } from '../test/montar';
import { teclearPin } from '../test/montar';

describe('caja del cobrador', () => {
  it('con arqueo no ciego muestra la ecuación en vivo', async () => {
    await montarConSesion('/caja', { api: { rol: 'cobrador' } });
    expect(await screen.findByTestId('esperado')).toHaveTextContent('$');
  });

  it('con arqueo ciego no muestra el esperado ni antes ni después del precierre', async () => {
    const { api } = await montarConSesion('/caja', {
      api: { rol: 'cobrador', config: { arqueo_ciego: true }, panelCajas: false },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Precerrar caja' }));
    expect(screen.queryByTestId('esperado')).not.toBeInTheDocument();
    await teclearPin('7');
    await userEvent.click(screen.getByRole('button', { name: '000' }));
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar precierre' }));
    await waitFor(() => expect(api.recibidos.precierre).toHaveLength(1));
    expect(await screen.findByText('En precierre')).toBeInTheDocument();
    expect(screen.queryByTestId('esperado')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/esperado:|Efectivo esperado|Faltan|Sobran/);
  });
});

describe('panel de cajas', () => {
  it('muestra las rutas con su estado y pide tratamiento ante un faltante', async () => {
    const { api } = await montarConSesion('/caja');
    const lista = await screen.findByRole('list', { name: 'Cajas por ruta' });
    expect(within(lista).getAllByRole('listitem')).toHaveLength(5);
    expect(within(lista).getByText('Faltan $ 5.000')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Ver caja de Ruta Norte (ficticia)' }),
    );
    const contado = await screen.findByLabelText('Efectivo recibido en pesos');
    expect(contado).toHaveValue('115000');
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar caja' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Elige qué hacer con el faltante.');
    await userEvent.click(screen.getByLabelText('Descontar al cobrador'));
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar caja' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sí, cerrar' }));
    expect(await screen.findByRole('heading', { name: 'Caja cerrada' })).toBeInTheDocument();
    expect(api.caja.cuenta.at(-1)).toMatchObject({ origen: 'faltante_arqueo', monto: 5000 });
  });
});
