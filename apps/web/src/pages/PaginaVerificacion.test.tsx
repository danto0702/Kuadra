import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { montarApp, montarConSesion, teclearPin } from '../test/montar';

const bandeja = () => screen.findByTestId('bandeja', {}, { timeout: 5000 });
const pago = () => screen.getByTestId('bandeja').getAttribute('data-pago');
const montar = () => montarConSesion('/verificacion', { api: { bandeja: 6 } });

describe('bandeja de verificación', () => {
  it('A aprueba, avanza solo y Z deshace', async () => {
    const { db } = await montar();
    await bandeja();
    expect(screen.getByText('Quedan 7')).toBeInTheDocument();
    const primero = pago();
    await userEvent.keyboard('a');
    await screen.findByText('Quedan 6');
    expect(pago()).not.toBe(primero);
    expect(await db.decisiones.count()).toBe(1);
    await userEvent.keyboard('z');
    await screen.findByText('Quedan 7');
    await waitFor(() => expect(pago()).toBe(primero));
    expect(await db.decisiones.count()).toBe(0);
  });

  it('Z vuelve al mismo comprobante aunque la decisión tarde en terminar de guardarse', async () => {
    const { db } = await montar();
    await bandeja();
    const primero = pago();
    const poner = db.decisiones.put.bind(db.decisiones);
    let soltar = () => undefined as void;
    const espera = new Promise<void>((r) => (soltar = r));
    db.decisiones.put = (async (d: never) => {
      const clave = await poner(d);
      await espera;
      return clave;
    }) as never;
    await userEvent.keyboard('a');
    await screen.findByText('Quedan 6');
    await userEvent.keyboard('z');
    await screen.findByText('Quedan 7');
    await waitFor(() => expect(pago()).toBe(primero));
    await act(async () => {
      soltar();
      await espera;
    });
    expect(pago()).toBe(primero);
  });

  it('Z muestra el comprobante deshecho desde el primer momento', async () => {
    const { db } = await montar();
    await bandeja();
    const primero = pago();
    await userEvent.keyboard('a');
    await screen.findByText('Quedan 6');
    const borrar = db.decisiones.delete.bind(db.decisiones);
    let soltar = () => undefined as void;
    const espera = new Promise<void>((r) => (soltar = r));
    db.decisiones.delete = (async (id: string) => {
      await borrar(id);
      await espera;
    }) as never;
    await userEvent.keyboard('z');
    await screen.findByText('Quedan 7');
    expect(pago()).toBe(primero);
    await act(async () => {
      soltar();
      await espera;
    });
    expect(pago()).toBe(primero);
  });

  it('R y un número rechaza con ese motivo; 4 exige texto', async () => {
    const { db } = await montar();
    await bandeja();
    await userEvent.keyboard('r2');
    await screen.findByText('Quedan 6');
    expect((await db.decisiones.toArray())[0]).toMatchObject({
      aprobar: false,
      motivo: 'Comprobante adulterado',
    });
    await userEvent.keyboard('r4');
    const hoja = await screen.findByRole('dialog');
    await userEvent.click(within(hoja).getByRole('button', { name: 'Rechazar' }));
    expect(await within(hoja).findByRole('alert')).toHaveTextContent('obligatorio');
    await userEvent.type(within(hoja).getByLabelText('Escribe el motivo'), 'Cuenta equivocada');
    await userEvent.click(within(hoja).getByRole('button', { name: 'Rechazar' }));
    await screen.findByText('Quedan 5');
    expect((await db.decisiones.orderBy('orden').toArray())[1]!.motivo).toBe('Cuenta equivocada');
  });

  it('navega con J y K, muestra alertas con texto y la ayuda con ?', async () => {
    await montar();
    await bandeja();
    const primero = pago();
    await userEvent.keyboard('j');
    expect(pago()).not.toBe(primero);
    await userEvent.keyboard('k');
    expect(pago()).toBe(primero);
    // El segundo comprobante ficticio entró a la cuenta del cobrador.
    await userEvent.keyboard('j');
    expect(screen.getByRole('list', { name: 'Alertas de riesgo' })).toHaveTextContent(
      /Revisar:|Riesgo:/,
    );
    await userEvent.keyboard('?');
    expect(await screen.findByRole('dialog', { name: 'Atajos de teclado' })).toBeInTheDocument();
  });

  it('el cobrador no ve el destino ni la bandeja', async () => {
    await montarConSesion('/verificacion', { api: { rol: 'cobrador' } });
    expect(screen.getByText(/Solo el administrador o el supervisor/)).toBeInTheDocument();
    expect(screen.queryByTestId('bandeja')).not.toBeInTheDocument();
  });

  it('el cobrador no tiene el enlace en Más', async () => {
    await montarConSesion('/mas', { api: { rol: 'cobrador' } });
    expect(screen.queryByRole('link', { name: /Verificación/ })).not.toBeInTheDocument();
  });
});

describe('entrada con correo', () => {
  it('pide un PIN local dos veces y entra', async () => {
    const { db } = montarApp();
    await userEvent.click(await screen.findByRole('button', { name: 'Entrar con correo' }));
    await userEvent.type(screen.getByLabelText('Correo'), 'admin@demo.example');
    await userEvent.type(screen.getByLabelText('Contraseña'), 'demo-kuadra');
    await userEvent.click(screen.getByRole('checkbox', { name: /Acepto los/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /mayor de 18/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    await screen.findByRole('heading', { name: 'Crea tu PIN de este dispositivo' });
    expect(await db.sesion.count()).toBe(0);
    await teclearPin('246810');
    await screen.findByText('Repite el PIN');
    await teclearPin('246810');
    await screen.findByRole('navigation', { name: 'Principal' }, { timeout: 5000 });
    expect(await db.sesion.count()).toBe(1);
  }, 20_000);

  it('credenciales malas avisan', async () => {
    montarApp();
    await userEvent.click(await screen.findByRole('button', { name: 'Entrar con correo' }));
    await userEvent.type(screen.getByLabelText('Correo'), 'otro@demo.example');
    await userEvent.type(screen.getByLabelText('Contraseña'), 'x');
    await userEvent.click(screen.getByRole('checkbox', { name: /Acepto los/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /mayor de 18/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Correo o contraseña incorrectos.');
  });
});

describe('oficina y rechazos', () => {
  it('registra un pago de oficina y el cliente queda con menos saldo', async () => {
    const { db, api } = await montarConSesion('/');
    const enlaces = await screen.findAllByRole('link', { name: /Tienda|Peluquería|Frutas/ });
    await userEvent.click(enlaces[0]!);
    await userEvent.click(await screen.findByRole('button', { name: 'Registrar pago de oficina' }));
    const hoja = await screen.findByRole('dialog');
    await userEvent.type(within(hoja).getByLabelText('Monto recibido'), '5000');
    await userEvent.selectOptions(within(hoja).getByLabelText('Banco o billetera'), 'Nequi');
    await userEvent.type(within(hoja).getByLabelText('Referencia del pago'), 'OF-1');
    await userEvent.click(within(hoja).getByRole('button', { name: 'Registrar pago' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.rpcLlamadas.some((l) => l.nombre === 'registrar_pago_oficina')).toBe(true);
    expect(await screen.findByText(/Digital \(oficina\)/)).toBeInTheDocument();
    expect((await db.pagos.toArray()).filter((p) => p.origen === 'oficina')).toHaveLength(1);
  });
});

describe('rechazo con la caja cerrada', () => {
  async function abrirRechazo(rol: 'admin' | 'supervisor' = 'admin') {
    const m = await montarConSesion('/verificacion', {
      api: { bandeja: 6, bandejaCajaCerrada: true, rol },
    });
    await bandeja();
    // El segundo comprobante ficticio entró a la cuenta del cobrador (caja de ayer, cuadrada).
    await userEvent.keyboard('jr');
    return { ...m, hoja: await screen.findByRole('dialog') };
  }

  it('propone el reintegro y el administrador lo confirma', async () => {
    const { db, hoja } = await abrirRechazo();
    await within(hoja).findByText(/Se propone un reintegro de \$ 5\.000/);
    await userEvent.keyboard('1');
    await screen.findByText('Quedan 6');
    expect((await db.decisiones.toArray())[0]).toMatchObject({ reintegro: 5000 });
  });

  it('sin movimiento exige motivo y los números del motivo no disparan el rechazo', async () => {
    const { db, hoja } = await abrirRechazo();
    await userEvent.click(await within(hoja).findByLabelText('Sin movimiento'));
    const motivo = within(hoja).getByRole('button', { name: /No ingresó al banco/ });
    expect(motivo).toBeDisabled();
    await userEvent.type(within(hoja).getByLabelText('Por qué no se reintegra'), 'Caso 1');
    expect(await db.decisiones.count()).toBe(0);
    await userEvent.click(motivo);
    await screen.findByText('Quedan 6');
    expect((await db.decisiones.toArray())[0]).toMatchObject({
      reintegro: 0,
      motivo_sin_reintegro: 'Caso 1',
    });
  });

  it('el supervisor no puede confirmar un reintegro', async () => {
    const { hoja } = await abrirRechazo('supervisor');
    await within(hoja).findByText(/lo debe hacer un administrador/);
    expect(within(hoja).getByRole('button', { name: /No ingresó al banco/ })).toBeDisabled();
  });
});
