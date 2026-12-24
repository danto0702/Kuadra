import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { montarConSesion } from '../test/montar';
import { emv } from '../test/qr';

async function abrirQr(config: Record<string, unknown>, rol?: 'cobrador' | 'admin') {
  await montarConSesion('/', { api: { config, rol } });
  await userEvent.click((await screen.findAllByRole('button', { name: /^Cobrar a/ }))[0]!);
  await userEvent.click(await screen.findByRole('button', { name: 'Digital' }));
  await userEvent.click(screen.getByRole('button', { name: 'Mostrar QR del negocio' }));
}

describe('QR del negocio al cobrar', () => {
  it('dibuja el contenido guardado, dice a nombre de quién y no pierde el cobro', async () => {
    await montarConSesion('/', { api: { config: { qr_contenido: emv() } } });
    await userEvent.click((await screen.findAllByRole('button', { name: /^Cobrar a/ }))[0]!);
    await userEvent.click(await screen.findByRole('button', { name: 'Digital' }));
    await userEvent.type(screen.getByLabelText('Referencia del pago'), 'REF-FICTICIA');
    await userEvent.click(screen.getByRole('button', { name: 'Mostrar QR del negocio' }));
    expect(
      await screen.findByRole('img', { name: 'Código QR para pagar al negocio' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/A nombre de: NEGOCIO FICTICIO/)).toBeInTheDocument();
    expect(screen.getByText('Negocio de demostración (ficticio)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen.getByLabelText('Referencia del pago')).toHaveValue('REF-FICTICIA');
  });

  it('sin configurar, el administrador va a agregarlos y se cierran las hojas', async () => {
    await abrirQr({ qr_url: '', llaves: [] });
    await userEvent.click(await screen.findByRole('link', { name: 'Agregarlos ahora' }));
    expect(await screen.findByRole('button', { name: 'Guardar QR y llaves' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('sin configurar, a los demás se les dice quién los agrega', async () => {
    await abrirQr({ qr_url: '', llaves: [] }, 'cobrador');
    expect(await screen.findByText(/Tu administrador los agrega/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Agregarlos ahora' })).not.toBeInTheDocument();
  });
});
