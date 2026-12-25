import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { montarConSesion } from '../test/montar';

/** Cobra al primer cliente, espera el envío y deja la hoja de éxito abierta. */
async function cobrarYEnviar(rol: 'cobrador' | 'supervisor' | 'admin') {
  const { db } = await montarConSesion('/', { api: { rol } });
  await userEvent.click((await screen.findAllByRole('button', { name: /^Cobrar a/ }))[0]!);
  const hoja = await screen.findByRole('dialog');
  await userEvent.click(within(hoja).getByRole('button', { name: 'Efectivo' }));
  await userEvent.click(within(hoja).getByRole('button', { name: 'Confirmar' }));
  await screen.findByRole('button', { name: 'Deshacer' });
  if (rol === 'supervisor') {
    // No sale de una: el servidor no le deja anular lo enviado.
    await screen.findByText(/Se envía solo en un momento/);
    const pago = (await db.pagos.where('estado').equals('pendiente').first())!;
    await db.pagos.put({ ...pago, estado: 'subido' });
  }
  await screen.findByText(/Enviado al servidor/);
  return db;
}

describe('Deshacer un cobro ya enviado', () => {
  it('el supervisor no ve el botón: el servidor no se lo permite', async () => {
    await cobrarYEnviar('supervisor');
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Deshacer' })).not.toBeInTheDocument(),
    );
  });

  it('el cobrador lo sigue viendo', async () => {
    await cobrarYEnviar('cobrador');
    await userEvent.click(await screen.findByRole('button', { name: 'Deshacer' }));
    expect(await screen.findByRole('button', { name: 'Confirmar y deshacer' })).toBeInTheDocument();
  });
});
