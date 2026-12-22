import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { claveReporte } from '../datos/reportes';
import { ID_ORG, ID_PERFIL } from '../datos/apiSimulada';
import type { ReporteGuardado } from '../datos/reportes';
import { montarConSesion } from '../test/montar';

const guardado = (db: Awaited<ReturnType<typeof montarConSesion>>['db']) =>
  db.leerMeta<ReporteGuardado>(claveReporte(ID_ORG, ID_PERFIL));

const enLinea = (valor: boolean) =>
  vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(valor);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('reportes', () => {
  it('muestra las cifras, guarda el último reporte y permite ver la serie como tabla', async () => {
    const { db } = await montarConSesion('/reportes');
    expect(await screen.findByRole('heading', { name: 'Recaudado' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Cartera en riesgo (PAR)' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Cartera hoy' })).toBeInTheDocument();
    await waitFor(async () => expect(await guardado(db)).toBeTruthy());
    await userEvent.click(screen.getByRole('button', { name: 'Ver como tabla' }));
    expect(screen.getByRole('columnheader', { name: 'Esperado' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Ordenar por' })).toBeInTheDocument();
  });

  it('un periodo que aún no empieza se muestra sin serie', async () => {
    await montarConSesion('/reportes');
    await screen.findByRole('heading', { name: 'Recaudado' });
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Periodo' }),
      'Personalizado',
    );
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2099-01-01' } });
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2099-01-31' } });
    expect(await screen.findByText(/todavía no ha empezado/)).toBeInTheDocument();
  });

  it.each(['cobrador', 'bodeguero'] as const)('%s no tiene acceso', async (rol) => {
    const { api } = await montarConSesion('/reportes', { api: { rol } });
    expect(await screen.findByText(/solo para administradores y supervisores/)).toBeInTheDocument();
    expect(api.rpcLlamadas.some((l) => l.nombre === 'reporte_indicadores')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Exportar' })).not.toBeInTheDocument();
  });

  it('el cobrador no ve Reportes en el menú', async () => {
    await montarConSesion('/mas', { api: { rol: 'cobrador' } });
    expect(screen.queryByRole('link', { name: /Reportes/ })).not.toBeInTheDocument();
  });

  it('una respuesta atrasada de un filtro viejo no pisa la del nuevo', async () => {
    const { api } = await montarConSesion('/reportes');
    await screen.findByRole('heading', { name: 'Recaudado' });
    const original = api.rpc.bind(api);
    let soltar = () => {};
    let lentas = 0;
    vi.spyOn(api, 'rpc').mockImplementation(async (nombre, args) => {
      const r = await original(nombre, args);
      if (nombre === 'reporte_indicadores' && lentas++ === 0) {
        await new Promise<void>((res) => (soltar = res));
      }
      return r;
    });
    const periodo = screen.getByRole('combobox', { name: 'Periodo' });
    await userEvent.selectOptions(periodo, '7_dias');
    await waitFor(() => expect(lentas).toBe(1));
    await userEvent.selectOptions(periodo, 'hoy');
    const titulo = () => screen.getByRole('heading', { name: /^Periodo:/ }).textContent;
    await waitFor(() => expect(titulo()).not.toMatch(/ a /));
    const antes = titulo();
    soltar();
    await new Promise((r) => setTimeout(r, 50));
    expect(titulo()).toBe(antes);
  });

  it('sin señal muestra el guardado con su hora, y al cerrar sesión se borra', async () => {
    const { db } = await montarConSesion('/reportes');
    await screen.findByRole('heading', { name: 'Recaudado' });
    await waitFor(async () => expect(await guardado(db)).toBeTruthy());
    enLinea(false);
    window.dispatchEvent(new Event('offline'));
    expect(
      await screen.findByText(/Sin señal: este es el último reporte guardado/),
    ).toBeInTheDocument();
    vi.restoreAllMocks();
    await userEvent.click(screen.getByRole('link', { name: 'Más' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Cerrar sesión y borrar datos de este teléfono' }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Sí, cerrar y borrar' }));
    await screen.findByRole('heading', { name: 'Entra a tu ruta' });
    expect(await guardado(db)).toBeUndefined();
  });

  it('sin señal y sin nada guardado lo explica', async () => {
    await montarConSesion('/');
    enLinea(false);
    await userEvent.click(screen.getByRole('link', { name: 'Más' }));
    await userEvent.click(screen.getByRole('link', { name: /Reportes/ }));
    expect(await screen.findByText(/todavía no hay un reporte guardado/)).toBeInTheDocument();
  });

  it('exportar avisa de datos personales y, si falla una página, no entrega archivo', async () => {
    const { api } = await montarConSesion('/reportes');
    await screen.findByRole('heading', { name: 'Recaudado' });
    const crear = vi.fn(() => 'blob:x');
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: crear, revokeObjectURL: vi.fn() }));
    await userEvent.click(screen.getByRole('button', { name: 'Exportar' }));
    const hoja = await screen.findByRole('dialog');
    expect(within(hoja).getByText(/datos personales/)).toBeInTheDocument();
    await userEvent.click(within(hoja).getByRole('radio', { name: 'CSV' }));
    api.fallarProximas(1, 500);
    await userEvent.click(within(hoja).getByRole('button', { name: 'Exportar' }));
    expect(await within(hoja).findByRole('alert')).toHaveTextContent('No se creó ningún archivo');
    expect(crear).not.toHaveBeenCalled();
    await userEvent.click(within(hoja).getByRole('button', { name: 'Exportar' }));
    expect(await within(hoja).findByText(/Archivo listo: kuadra-csv-/)).toBeInTheDocument();
    expect(crear).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe('comprobantes y documentos en la app', () => {
  it('ofrece el comprobante tras cobrar, en Cobros y en la ficha el estado de cuenta', async () => {
    await montarConSesion('/');
    await userEvent.click((await screen.findAllByRole('button', { name: /^Cobrar a/ }))[0]!);
    const hoja = await screen.findByRole('dialog');
    await userEvent.click(within(hoja).getByRole('button', { name: 'Efectivo' }));
    await userEvent.click(within(hoja).getByRole('button', { name: 'Confirmar' }));
    expect(
      await screen.findByRole('button', { name: 'Compartir comprobante (PDF)' }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Listo' }));
    await userEvent.click(screen.getByRole('link', { name: 'Cobros' }));
    await userEvent.click((await screen.findAllByRole('button', { name: /^Comprobante de/ }))[0]!);
    const comprobante = await screen.findByRole('dialog');
    expect(
      await within(comprobante).findByRole('link', { name: /Enviar texto por WhatsApp/ }),
    ).toHaveAttribute('href', expect.stringContaining('https://wa.me/57'));
  });

  it('la ficha genera estado de cuenta y paz y salvo', async () => {
    await montarConSesion('/');
    await userEvent.click(
      (await screen.findAllByRole('link', { name: /Tienda|Peluquería|Frutas/ }))[0]!,
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Estado de cuenta y paz y salvo' }),
    );
    const hoja = await screen.findByRole('dialog');
    expect(
      await within(hoja).findByRole('button', { name: 'Compartir paz y salvo (PDF)' }),
    ).toBeInTheDocument();
    expect(
      within(hoja).getByRole('button', { name: 'Compartir estado de cuenta (PDF)' }),
    ).toBeInTheDocument();
  });
});
