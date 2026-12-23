import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { montarApp, montarConSesion } from '../test/montar';

const escribir = async (etiqueta: string | RegExp, texto: string) =>
  userEvent.type(screen.getByLabelText(etiqueta), texto);

describe('mi plan', () => {
  it('muestra el estado, calcula el precio y reporta un pago que queda pendiente', async () => {
    const { api } = await montarConSesion('/plan');
    expect(await screen.findByTestId('plan-estado')).toHaveTextContent('En prueba');
    expect(screen.getAllByText(/no se renueva solo/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Wompi/i)).not.toBeInTheDocument();
    expect(await screen.findByTestId('total-plan')).toHaveTextContent('$');
    await userEvent.selectOptions(screen.getByLabelText(/Medio/), 'Nequi');
    await escribir(/Referencia del pago/, 'M123');
    await userEvent.click(screen.getByRole('button', { name: 'Reportar pago' }));
    expect(await screen.findByTestId('pago-pendiente')).toHaveTextContent('M123');
    expect(api.rpcLlamadas.filter((l) => l.nombre === 'reportar_pago_suscripcion')).toHaveLength(1);
  });

  it('en solo lectura avisa, no deja cerrar el aviso y deshabilita el registro', async () => {
    await montarConSesion('/clientes', { api: { suscripcion: 'solo_lectura' } });
    const aviso = await screen.findByTestId('aviso-plan');
    expect(aviso).toHaveTextContent('Solo lectura');
    expect(within(aviso).queryByRole('button', { name: 'Cerrar aviso' })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Nuevo cliente' })).toBeDisabled(),
    );
  });
});

describe('panel de plataforma', () => {
  const entrar = async (plataforma: boolean) => {
    const m = montarApp('/plataforma', { api: { plataforma } });
    await screen.findByRole('heading', { name: 'Panel de plataforma' });
    await escribir('Correo', 'admin@demo.example');
    await escribir('Contraseña', 'demo-kuadra');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar al panel' }));
    return m;
  };

  it('rechaza una cuenta que no administra la plataforma', async () => {
    await entrar(false);
    expect(await screen.findByText(/no tiene acceso al panel/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Resumen' })).not.toBeInTheDocument();
  });

  it('confirma un pago y genera un enlace de activación que no se guarda', async () => {
    const { db } = await entrar(true);
    expect(await screen.findByRole('heading', { name: 'Resumen' })).toBeInTheDocument();
    expect(screen.getByText(/No se ven clientes, créditos/)).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Secciones de la plataforma' });

    await userEvent.click(within(nav).getByRole('link', { name: 'Pagos' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Confirmar pago de/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar pago' }));
    expect(await screen.findByText('No hay pagos aquí.')).toBeInTheDocument();

    await userEvent.click(within(nav).getByRole('link', { name: 'Solicitudes' }));
    const [generar] = await screen.findAllByRole('button', { name: /^Generar enlace para/ });
    await userEvent.click(generar!);
    const enlace = (await screen.findByLabelText('Enlace')) as HTMLTextAreaElement;
    expect(enlace.value).toMatch(/\/activar#t=.+/);
    const token = enlace.value.split('#t=')[1]!;
    const guardado = JSON.stringify([
      await db.meta.toArray(),
      { ...window.localStorage },
      { ...window.sessionStorage },
    ]);
    expect(guardado).not.toContain(token);
  });
});

describe('dos créditos en la ficha', () => {
  it('permite un segundo crédito y renueva solo el saldo del elegido', async () => {
    const { db } = await montarConSesion('/clientes');
    await waitFor(async () => expect(await db.cuotas.count()).toBeGreaterThan(0));
    const creditos = await db.creditos.toArray();
    const cliente = (await db.clientes.get(creditos[0]!.cliente_id))!;
    await userEvent.click(
      await screen.findByRole('link', { name: new RegExp(cliente.apodo || cliente.nombre) }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Nuevo crédito' }));
    expect(screen.getByTestId('ya-debe')).toHaveTextContent('Ya tiene un crédito activo');
    await escribir('Valor a prestar', '200000');
    await userEvent.selectOptions(screen.getByLabelText('Cómo entregas el dinero'), 'ninguno');
    await userEvent.click(screen.getByRole('button', { name: 'Ver plan de cuotas' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar crédito' }));
    await waitFor(() => expect(screen.getAllByTestId('credito')).toHaveLength(2));

    const nuevo = screen
      .getAllByTestId('credito')
      .find((c) => c.textContent!.toLowerCase().includes('200.000'))!;
    const cuotas = await db.creditos.where('cliente_id').equals(cliente.id).toArray();
    const id = cuotas.find((c) => c.capital === 200_000)!.id;
    const saldo = (await db.cuotas.where('credito_id').equals(id).toArray()).reduce(
      (s, q) => s + q.valor - q.pagado,
      0,
    );
    await userEvent.click(within(nuevo).getByRole('button', { name: /^Renovar/ }));
    expect(await screen.findByText(/Saldo que falta por pagar/)).toHaveTextContent(
      saldo.toLocaleString('es-CO'),
    );
  });
});
