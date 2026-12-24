import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_SIN_QR, leerQr } from '../../datos/qrPago';
import { montarConSesion } from '../../test/montar';
import { emv } from '../../test/qr';

vi.mock('../../datos/qrPago', async (original) => ({
  ...(await original<typeof import('../../datos/qrPago')>()),
  leerQr: vi.fn(),
}));
const lector = vi.mocked(leerQr);
beforeEach(() => lector.mockReset());

const VACIO = { qr_url: '', llaves: [] };

async function entrar(config: Record<string, unknown> = VACIO, rol?: 'supervisor' | 'cobrador') {
  const m = await montarConSesion('/configuracion/pagos', { api: { config, rol } });
  if (!rol) await screen.findByRole('button', { name: 'Guardar QR y llaves' });
  return m;
}

const leida = async (m: Awaited<ReturnType<typeof entrar>>) =>
  (await m.api.admin.leer()).org.config;

const cargar = async (contenido: string) => {
  lector.mockResolvedValueOnce(contenido);
  await userEvent.upload(
    screen.getByLabelText('Imagen del QR'),
    new File(['x'], 'qr.png', { type: 'image/png' }),
  );
};
const guardar = () => userEvent.click(screen.getByRole('button', { name: 'Guardar QR y llaves' }));
const agregar = async (tipo: string, valor: string) => {
  await userEvent.selectOptions(screen.getByLabelText('Tipo de llave'), tipo);
  await userEvent.type(screen.getByLabelText('Número o llave'), valor);
  await userEvent.click(screen.getByRole('button', { name: 'Agregar llave' }));
};

describe('Configuración, QR y llaves', () => {
  it('carga, muestra a nombre de quién, guarda y este equipo lo ve', async () => {
    const m = await entrar();
    await cargar(emv());
    expect(
      await screen.findByText('A nombre de: NEGOCIO FICTICIO · CIUDAD FICTICIA'),
    ).toBeInTheDocument();
    expect(screen.getByText(/la plata llega a esa cuenta/)).toBeInTheDocument();
    expect(
      await screen.findByRole('img', { name: 'Código QR para pagar al negocio' }),
    ).toBeInTheDocument();
    await agregar('Nequi', '300 000 0000');
    await guardar();
    // Primera vez: no hay nada que reemplazar, no pide confirmación.
    expect(await screen.findByText(/cuando sincronicen con señal/)).toBeInTheDocument();
    expect(await leida(m)).toMatchObject({
      qr_contenido: emv(),
      llaves: [{ tipo: 'Nequi', valor: '3000000000' }],
    });
    await waitFor(async () =>
      expect((await m.db.leerMeta<{ config: object }>('org'))?.config).toMatchObject({
        qr_contenido: emv(),
      }),
    );
  });

  it('rechaza un QR de un solo pago o una imagen sin QR y conserva lo que había', async () => {
    await entrar();
    await cargar(emv({ monto: '5000' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/un solo pago/);
    lector.mockRejectedValueOnce(new Error(ERROR_SIN_QR));
    await userEvent.upload(
      screen.getByLabelText('Imagen del QR'),
      new File(['x'], 'a.png', { type: 'image/png' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(ERROR_SIN_QR);
    expect(screen.getByRole('button', { name: 'Cargar imagen del QR' })).toBeEnabled();
  });

  it('un QR de otro tipo exige marcar que ya se probó y no se enlaza', async () => {
    const m = await entrar();
    await cargar('https://pago.ejemplo.invalid/x');
    await guardar();
    expect(await screen.findByText(/marca la casilla/)).toBeInTheDocument();
    expect((await leida(m)).qr_contenido).toBeUndefined();
    expect(screen.queryByRole('link', { name: /ejemplo/ })).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Ya probé que este QR sirve para pagar' }),
    );
    await guardar();
    await screen.findByText(/cuando sincronicen/);
    expect((await leida(m)).qr_contenido).toBe('https://pago.ejemplo.invalid/x');
  });

  it('quitar pide confirmación y deja las claves fuera', async () => {
    const m = await entrar({
      qr_url: '/viejo.png',
      llaves: [{ tipo: 'Otra', valor: 'ficticia' }],
    });
    await userEvent.click(screen.getByRole('button', { name: 'Quitar QR' }));
    await userEvent.click(screen.getByRole('button', { name: 'Quitar Otra ficticia' }));
    await guardar();
    const hoja = await screen.findByRole('dialog', { name: 'Confirmar el cambio' });
    expect(hoja).toHaveTextContent('no verán QR ni llaves');
    await userEvent.click(within(hoja).getByRole('button', { name: 'Volver' }));
    expect((await leida(m)).qr_url).toBe('/viejo.png');
    await guardar();
    await userEvent.click(await screen.findByRole('button', { name: 'Sí, guardar' }));
    await screen.findByText(/cuando sincronicen/);
    const config = await leida(m);
    for (const clave of ['qr_url', 'qr_contenido', 'llaves'])
      expect(config).not.toHaveProperty(clave);
    expect(config.bancos).toBeDefined();
  });

  it('reemplazar un QR dice a quién pagarán; si otra persona lo cambió, no lo pisa', async () => {
    const m = await entrar({ qr_contenido: 'anterior', llaves: [] });
    await cargar(emv());
    await screen.findByText(/A nombre de/);
    await guardar();
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      /Desde ahora los clientes pagarán a.*NEGOCIO FICTICIO/,
    );
    const otra = emv({ nombre: 'OTRO NEGOCIO FICTICIO' });
    const org = (await m.api.admin.leer()).org;
    await m.api.admin.actualizarOrg('', {
      nombre: org.nombre,
      config: { ...org.config, qr_contenido: otra },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Sí, guardar' }));
    expect(await screen.findByText(/Otra persona cambió/)).toBeInTheDocument();
    expect(screen.getByText(/A nombre de: OTRO NEGOCIO FICTICIO/)).toBeInTheDocument();
    expect((await leida(m)).qr_contenido).toBe(otra);
  });

  it('«Ver como lo ve el cliente» muestra lo que está en pantalla, sin guardar', async () => {
    await entrar();
    await agregar('Bre-B', '@ficticio');
    await userEvent.click(screen.getByRole('button', { name: 'Ver como lo ve el cliente' }));
    expect(screen.getByRole('dialog', { name: 'QR del negocio' })).toHaveTextContent('@ficticio');
  });

  it('sin señal el botón queda deshabilitado con el motivo', async () => {
    await entrar();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Guardar QR y llaves' })).toBeDisabled(),
    );
    expect(screen.getByText('Sin señal: para guardar necesitas conexión.')).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('con el plan en solo lectura no se puede cambiar', async () => {
    await montarConSesion('/configuracion/pagos', { api: { suscripcion: 'solo_lectura' } });
    expect(await screen.findByText(/Tu plan está en solo lectura: no se puede/)).toBeVisible();
    for (const name of ['Guardar QR y llaves', 'Cambiar imagen', 'Agregar llave']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
  });

  it('el supervisor no tiene la sección: lo lleva a Plantillas', async () => {
    await montarConSesion('/configuracion/pagos', { api: { rol: 'supervisor' } });
    expect(await screen.findByText(/Aquí consultas las plantillas/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar QR y llaves' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'QR y llaves' })).not.toBeInTheDocument();
  });

  it('el cobrador no puede entrar', async () => {
    await entrar(VACIO, 'cobrador');
    expect(await screen.findByText(/Tu rol no puede ver la configuración/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar QR y llaves' })).not.toBeInTheDocument();
  });
});
