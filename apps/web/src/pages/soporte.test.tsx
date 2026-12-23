import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ID_ORG } from '../datos/apiSimulada';
import { describe, expect, it } from 'vitest';
import { montarApp, montarConSesion } from '../test/montar';

const MOTIVO = 'No me cuadra un saldo';

const autorizar = async (motivo = MOTIVO) => {
  await userEvent.type(await screen.findByLabelText('¿Para qué necesitas ayuda?'), motivo);
  await userEvent.click(screen.getByRole('button', { name: 'Autorizar acceso' }));
};

const ir = (nombre: string) =>
  userEvent.click(
    within(screen.getByRole('navigation', { name: 'Secciones de la plataforma' })).getByRole(
      'link',
      { name: nombre },
    ),
  );

const entrarAlPanel = async () => {
  await userEvent.type(screen.getByLabelText('Correo'), 'admin@demo.example');
  await userEvent.type(screen.getByLabelText('Contraseña'), 'demo-kuadra');
  await userEvent.click(screen.getByRole('button', { name: 'Entrar al panel' }));
  await screen.findByRole('heading', { name: 'Resumen' });
};

describe('soporte en la configuración de la empresa', () => {
  it('autoriza por un día, muestra el permiso y lo quita con confirmación', async () => {
    const { api } = await montarConSesion('/configuracion/soporte');
    expect(
      await screen.findByText(/no ve tus clientes ni tu cartera a menos que lo autorices/),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Política de tratamiento de datos' })).toHaveAttribute(
      'href',
      '/politica-de-datos/',
    );
    expect((await screen.findByLabelText('Duración')) as HTMLSelectElement).toHaveValue('24');
    await autorizar('abc');
    expect(screen.getByText(/entre 5 y 300/)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('¿Para qué necesitas ayuda?'));
    await autorizar();
    expect(await screen.findByText(`Motivo: ${MOTIVO}`)).toBeInTheDocument();
    expect(screen.getByText('PascalIA no ha ingresado.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Quitar acceso' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sí, quitar acceso' }));
    expect(await screen.findByText(/Lo quitaste/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Autorizar acceso' })).toBeInTheDocument();
    expect((await api.admin.leerSoporte(ID_ORG)).vigente).toBeNull();
  });
});

describe('soporte en la plataforma', () => {
  it('sin permiso dice cómo pedirlo', async () => {
    montarApp('/plataforma/empresas', { api: { plataforma: true } });
    await screen.findByRole('heading', { name: 'Panel de plataforma' });
    await userEvent.type(screen.getByLabelText('Correo'), 'admin@demo.example');
    await userEvent.type(screen.getByLabelText('Contraseña'), 'demo-kuadra');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar al panel' }));
    await userEvent.click(await screen.findByRole('link', { name: /Negocio de demostración/ }));
    expect(await screen.findByText(/Configuración → Soporte/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Entrar a ver' })).not.toBeInTheDocument();
  });

  it('entra, consulta en memoria y pierde el acceso cuando la empresa lo quita', async () => {
    const { api, db } = montarApp('/plataforma', { api: { plataforma: true } });
    await screen.findByRole('heading', { name: 'Panel de plataforma' });
    await api.acceso('demo', '123456');
    await api.admin.autorizarSoporte(ID_ORG, MOTIVO, 24);
    await entrarAlPanel();
    await userEvent.click(await screen.findByRole('link', { name: /Negocio de demostración/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Entrar a ver' }));
    expect(screen.getByText(/queda registrado/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));

    expect(await screen.findByTestId('aviso-soporte')).toHaveTextContent(
      'Solo lectura · la empresa ve este ingreso · vence',
    );
    expect(await screen.findByRole('heading', { name: 'Personas' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Clientes' }));
    await userEvent.type(screen.getByLabelText('Nombre o apodo del cliente'), 'a');
    await userEvent.click(screen.getByRole('button', { name: 'Buscar' }));
    expect(screen.getByText('Escribe al menos 2 letras.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Nombre o apodo del cliente'), 'r');
    await userEvent.clear(screen.getByLabelText('Nombre o apodo del cliente'));
    await userEvent.type(screen.getByLabelText('Nombre o apodo del cliente'), 'an');
    await userEvent.click(screen.getByRole('button', { name: 'Buscar' }));
    const [ver] = await screen.findAllByRole('button', { name: /^Ver ficha de/ });
    const nombre = ver!.getAttribute('aria-label')!.replace('Ver ficha de ', '');
    await userEvent.click(ver!);
    expect(await screen.findByRole('heading', { name: nombre })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Cuotas' })).toBeInTheDocument();

    const guardado = JSON.stringify([
      await db.meta.toArray(),
      await db.clientes.toArray(),
      { ...window.localStorage },
      { ...window.sessionStorage },
      window.history.state,
    ]);
    expect(guardado).not.toContain(nombre);

    const concesion = (await api.admin.leerSoporte(ID_ORG)).vigente!;
    expect(concesion.ingresos).toHaveLength(1);
    await api.admin.quitarSoporte(concesion.id);
    await userEvent.click(screen.getByRole('button', { name: 'Cajas' }));
    expect(await screen.findByRole('button', { name: 'Volver a entrar' })).toBeInTheDocument();
    expect(screen.queryByTestId('aviso-soporte')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Volver a entrar' }));
    expect(await screen.findByText(/no ha autorizado el acceso o ya venció/)).toBeInTheDocument();
  });

  it('el resumen cuenta las empresas con permiso', async () => {
    const { api } = montarApp('/plataforma', { api: { plataforma: true } });
    await screen.findByRole('heading', { name: 'Panel de plataforma' });
    await api.acceso('demo', '123456');
    await api.admin.autorizarSoporte(ID_ORG, MOTIVO, 72);
    await entrarAlPanel();
    expect(await screen.findByText('Con permiso de soporte (1)')).toBeInTheDocument();
    await ir('Empresas');
    await waitFor(() =>
      expect(screen.queryByText('Con permiso de soporte (1)')).not.toBeInTheDocument(),
    );
  });
});
