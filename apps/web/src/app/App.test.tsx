import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { montarApp, montarConSesion, teclearPin } from '../test/montar';

describe('acceso', () => {
  it('pide aceptar términos y mayoría de edad, sin casillas marcadas', async () => {
    montarApp();
    const terminos = await screen.findByRole('checkbox', { name: /Acepto los/ });
    const mayor = screen.getByRole('checkbox', { name: /mayor de 18/ });
    expect(terminos).not.toBeChecked();
    expect(mayor).not.toBeChecked();
    expect(screen.getByRole('link', { name: 'Términos de uso' })).toHaveAttribute(
      'href',
      '/terminos/',
    );
    expect(screen.getByRole('link', { name: 'Política de datos' })).toHaveAttribute(
      'href',
      '/politica-de-datos/',
    );
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeDisabled();
  });

  it('el PIN no muestra los dígitos escritos', async () => {
    montarApp();
    await screen.findByRole('group', { name: 'Teclado numérico' });
    await teclearPin('12');
    expect(screen.queryByText('12')).not.toBeInTheDocument();
    expect(screen.getByText('2 de 6 dígitos')).toBeInTheDocument();
  });

  it('entra con usuario y PIN, guarda la aceptación y luego desbloquea con el PIN', async () => {
    const { db } = montarApp();
    await userEvent.type(await screen.findByLabelText('Usuario'), 'demo');
    await teclearPin('123456');
    await userEvent.click(screen.getByRole('checkbox', { name: /Acepto los/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /mayor de 18/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    await screen.findByRole('navigation', { name: 'Principal' }, { timeout: 5000 });
    const aceptacion = await db.leerMeta<{
      mayor_de_18: boolean;
      version: string;
      terminos_en: string;
    }>('aceptacion');
    expect(aceptacion?.mayor_de_18).toBe(true);
    expect(aceptacion?.version).toBeTruthy();
    expect(aceptacion?.terminos_en).toBeTruthy();
  });

  it('un PIN incorrecto en el login avisa sin entrar', async () => {
    montarApp();
    await userEvent.type(await screen.findByLabelText('Usuario'), 'demo');
    await teclearPin('000000');
    await userEvent.click(screen.getByRole('checkbox', { name: /Acepto los/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /mayor de 18/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Usuario o PIN incorrecto.');
  });

  it('se bloquea por inactividad y se desbloquea con el PIN sin conexión', async () => {
    await montarConSesion('/', { inactividadMs: 300 });
    await screen.findByRole('heading', { name: /Hola/ }, { timeout: 4000 });
    await teclearPin('111111');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'PIN incorrecto. Te quedan 4 intentos',
    );
    await teclearPin('123456');
    await screen.findByRole('navigation', { name: 'Principal' }, { timeout: 5000 });
  });

  it('cinco PIN incorrectos borran los datos y vuelven al acceso con aviso', async () => {
    const { db } = await montarConSesion('/', { inactividadMs: 300 });
    await screen.findByRole('heading', { name: /Hola/ }, { timeout: 4000 });
    for (let i = 0; i < 5; i += 1) {
      await teclearPin('111111');
      if (i < 4) await screen.findByText('0 de 6 dígitos', {}, { timeout: 5000 });
    }
    await screen.findByRole('heading', { name: 'Entra a tu ruta' }, { timeout: 8000 });
    expect(screen.getByRole('alert')).toHaveTextContent('Borramos los datos de este teléfono');
    expect(await db.clientes.count()).toBe(0);
    expect(await db.sesion.count()).toBe(0);
  }, 30_000);
});

describe('Más: cerrar sesión y borrar datos', () => {
  it('borra la base local y regresa al acceso', async () => {
    const { db } = await montarConSesion('/mas');
    expect(await db.clientes.count()).toBeGreaterThan(0);
    await userEvent.click(
      screen.getByRole('button', { name: 'Cerrar sesión y borrar datos de este teléfono' }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Sí, cerrar y borrar' }));
    await screen.findByRole('heading', { name: 'Entra a tu ruta' });
    expect(await db.clientes.count()).toBe(0);
    expect(await db.sesion.count()).toBe(0);
    expect(await db.meta.count()).toBe(0);
  });
});

describe('cobro', () => {
  it('cobra en efectivo en 3 toques y, con señal, el pago sale enseguida', async () => {
    const { db } = await montarConSesion('/');
    const botones = await screen.findAllByRole('button', { name: /^Cobrar a/ });
    let toques = 0;
    await userEvent.click(botones[0]!);
    toques += 1;
    const hoja = await screen.findByRole('dialog');
    await userEvent.click(within(hoja).getByRole('button', { name: 'Efectivo' }));
    toques += 1;
    await userEvent.click(within(hoja).getByRole('button', { name: 'Confirmar' }));
    toques += 1;
    await screen.findByRole('heading', { name: 'Cobro registrado' });
    expect(toques).toBe(3);
    expect(await screen.findByText(/Enviado al servidor/)).toBeInTheDocument();
    expect(await db.outbox.where('estado').equals('pendiente').count()).toBe(0);
    expect(screen.getByRole('link', { name: /Enviar comprobante por WhatsApp/ })).toHaveAttribute(
      'href',
      expect.stringContaining('https://wa.me/57'),
    );
    expect(await screen.findByRole('button', { name: 'Deshacer' })).toBeInTheDocument();
  });

  it('sin señal queda en la cola, y Deshacer lo quita de ahí', async () => {
    const linea = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { db } = await montarConSesion('/');
    await userEvent.click((await screen.findAllByRole('button', { name: /^Cobrar a/ }))[0]!);
    const hoja = await screen.findByRole('dialog');
    await userEvent.click(within(hoja).getByRole('button', { name: 'Efectivo' }));
    await userEvent.click(within(hoja).getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText(/Se enviará cuando haya señal/)).toBeInTheDocument();
    expect(await db.outbox.where('estado').equals('pendiente').count()).toBe(1);
    await userEvent.click(await screen.findByRole('button', { name: 'Deshacer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await db.outbox.count()).toBe(0);
    expect(await db.pagos.where('estado').equals('pendiente').count()).toBe(0);
    linea.mockRestore();
  });

  it('el pago digital exige cuenta, banco y referencia', async () => {
    await montarConSesion('/');
    await userEvent.click((await screen.findAllByRole('button', { name: /^Cobrar a/ }))[0]!);
    const hoja = await screen.findByRole('dialog');
    await userEvent.click(within(hoja).getByRole('button', { name: 'Digital' }));
    await userEvent.click(within(hoja).getByRole('button', { name: 'Confirmar' }));
    expect(await within(hoja).findByRole('alert')).toHaveTextContent('Elige a qué cuenta');
    await userEvent.click(within(hoja).getByRole('radio', { name: /Mi cuenta personal/ }));
    await userEvent.click(within(hoja).getByRole('button', { name: 'Confirmar' }));
    expect(await within(hoja).findByRole('alert')).toHaveTextContent('Elige el banco');
    await userEvent.selectOptions(within(hoja).getByLabelText('Banco o billetera'), 'Nequi');
    await userEvent.click(within(hoja).getByRole('button', { name: 'Confirmar' }));
    expect(await within(hoja).findByRole('alert')).toHaveTextContent('referencia');
  });

  it('con la caja cerrada avisa y bloquea el cobro', async () => {
    await montarConSesion('/', { api: { cajaAbierta: false } });
    expect(
      await screen.findByText(
        'Tu caja de hoy no está abierta. Pídele a tu supervisor que la abra.',
      ),
    ).toBeInTheDocument();
    const botones = await screen.findAllByRole('button', { name: /^Cobrar a/ });
    botones.forEach((b) => expect(b).toBeDisabled());
  });

  it('editar el monto usa el teclado propio', async () => {
    await montarConSesion('/');
    await userEvent.click((await screen.findAllByRole('button', { name: /^Cobrar a/ }))[0]!);
    await userEvent.click(await screen.findByRole('button', { name: 'Editar monto' }));
    await teclearPin('2500');
    await userEvent.click(screen.getByRole('button', { name: 'Listo' }));
    expect(await screen.findByTestId('monto-cobro')).toHaveTextContent('$ 2.500');
  });

  it('el QR sin configurar muestra un mensaje claro', async () => {
    await montarConSesion('/', { api: { config: { qr_url: '', llaves: [] } } });
    await userEvent.click((await screen.findAllByRole('button', { name: /^Cobrar a/ }))[0]!);
    await userEvent.click(await screen.findByRole('button', { name: 'Digital' }));
    await userEvent.click(screen.getByRole('button', { name: 'Mostrar QR del negocio' }));
    expect(await screen.findByText(/aún no configuró su QR/)).toBeInTheDocument();
  });
});
