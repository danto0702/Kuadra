import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app/App';
import { ProveedorApp } from '../app/contexto';
import { irAWompi } from '../componentes/plan/irAWompi';
import { ErrorApi } from '../datos/api';
import { ApiSimulada } from '../datos/apiSimulada';
import { dbSinLlave } from '../datos/pruebas';
import { recordarIntento } from '../datos/regresoPago';
import { ServicioAcceso } from '../seguridad/acceso';
import { montarApp, montarConSesion, teclearPin } from '../test/montar';

const BOTON = 'Pagar con tarjeta, PSE o Nequi por Wompi';
const REF = `KUA-${'a'.repeat(32)}`;
const regreso = () => screen.findByTestId('regreso-pago', {}, { timeout: 5000 });
const conEstado = (estado: string) =>
  waitFor(() => expect(screen.getByTestId('regreso-pago')).toHaveAttribute('data-estado', estado), {
    timeout: 5000,
  });

/** Vuelve de Wompi con la app cerrada: entra y queda en la misma dirección. */
async function volverDeWompi(
  resultado: 'aprobado' | 'rechazado' | 'pendiente' | 'por_revisar',
  preparar?: (m: ReturnType<typeof montarApp>) => void,
) {
  const m = montarApp(`/plan?pago=${REF}&id=demo-1`, { api: { wompi: 'activo' } });
  m.api.pagosEnLinea.sembrar(REF, resultado);
  preparar?.(m);
  await userEvent.click(await screen.findByRole('button', { name: 'Entrar a la demostración' }));
  return m;
}

afterEach(() => vi.unstubAllGlobals());

describe('pago en línea en Mi plan', () => {
  it('ofrece Wompi, simula un pago aprobado sin salir y reactiva el plan', async () => {
    const { db, api } = await montarConSesion('/plan', {
      api: { wompi: 'activo', suscripcion: 'solo_lectura' },
    });
    await userEvent.click(await screen.findByRole('button', { name: BOTON }));
    await userEvent.click(await screen.findByRole('button', { name: 'Aprobar pago' }));
    await conEstado('aprobado');
    await waitFor(() => expect(screen.getByTestId('plan-estado')).toHaveTextContent('Activa'));
    expect(await db.meta.get('cola_pausada')).toBeUndefined();
    expect(api.suscripcion.pagos.filter((p) => p.medio === 'wompi')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar aviso' }));
    expect(screen.queryByTestId('regreso-pago')).not.toBeInTheDocument();
    expect(await db.meta.get('pago_regreso')).toBeUndefined();
  });

  it('sin llaves no aparece y el pago a mano sigue', async () => {
    await montarConSesion('/plan');
    expect(await screen.findByRole('button', { name: 'Reportar pago' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: BOTON })).not.toBeInTheDocument();
  });

  it('avisa el modo de prueba y no lo ofrece con un reporte por confirmar', async () => {
    await montarConSesion('/plan', { api: { wompi: 'pruebas' } });
    expect(await screen.findByText('Modo de prueba: no se cobra')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Referencia del pago/), 'M1');
    await userEvent.click(screen.getByRole('button', { name: 'Reportar pago' }));
    expect(await screen.findByText(/así no pagas dos veces/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: BOTON })).not.toBeInTheDocument();
  });

  it('no envía dos veces ni navega a una dirección que no sea la de Wompi', async () => {
    const { api } = await montarConSesion('/plan', { api: { wompi: 'activo' } });
    api.pagos.simular = undefined as never;
    let soltar: (url: string) => void = () => undefined;
    const crear = vi.fn(
      () =>
        new Promise<{ url: string; referencia: string; monto: number }>((res) => {
          soltar = (url) => res({ url, referencia: REF, monto: 179_000 });
        }),
    );
    api.pagos.crear = crear;
    const boton = await screen.findByRole('button', { name: BOTON });
    await userEvent.dblClick(boton);
    expect(boton).toBeDisabled();
    expect(crear).toHaveBeenCalledTimes(1);
    soltar('https://checkout.wompi.co.example/p/');
    expect(await screen.findByText(/No pudimos abrir el pago en línea/)).toBeInTheDocument();
  });

  it('solo navega al checkout de Wompi', () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { assign });
    expect(irAWompi('http://checkout.wompi.co/p/')).toBe(false);
    expect(irAWompi('https://evil.example/https://checkout.wompi.co/')).toBe(false);
    expect(assign).not.toHaveBeenCalled();
    expect(irAWompi('https://checkout.wompi.co/p/?reference=x')).toBe(true);
    expect(assign).toHaveBeenCalledWith('https://checkout.wompi.co/p/?reference=x');
  });
});

describe('regreso desde Wompi', () => {
  it('rechazado: deja intentar de nuevo', async () => {
    await volverDeWompi('rechazado');
    await conEstado('rechazado');
    expect(screen.getByTestId('regreso-pago')).toHaveTextContent('Puedes intentar de nuevo');
    expect(await screen.findByRole('button', { name: BOTON })).toBeInTheDocument();
  });

  it('por revisar: pide no pagar otra vez, muestra contacto y oculta el botón', async () => {
    await volverDeWompi('por_revisar');
    await conEstado('por_revisar');
    expect(await regreso()).toHaveTextContent('No pagues otra vez');
    expect(screen.getAllByRole('link', { name: /Escríbenos/ }).length).toBeGreaterThan(0);
    await screen.findByRole('button', { name: 'Reportar pago' });
    expect(screen.queryByRole('button', { name: BOTON })).not.toBeInTheDocument();
  });

  it('pendiente: se puede revisar y no bloquea otro intento', async () => {
    const { api } = await volverDeWompi('pendiente');
    await conEstado('creado');
    expect(await regreso()).toHaveTextContent('se activa solo');
    expect(await screen.findByRole('button', { name: BOTON })).toBeInTheDocument();
    api.suscripcion.resolverEnLinea(REF, 'aprobado');
    await userEvent.click(screen.getByRole('button', { name: 'Revisar' }));
    await conEstado('aprobado');
  });

  it('sin red ofrece reintentar y no pierde el aviso', async () => {
    let fallar = true;
    await volverDeWompi('aprobado', ({ api }) => {
      const original = api.pagos.verificar;
      api.pagos.verificar = async (d) => {
        if (fallar) throw new ErrorApi(0, 'Sin conexión');
        return original(d);
      };
    });
    await conEstado('error');
    fallar = false;
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await conEstado('aprobado');
  });

  it('conserva la dirección y el aviso con la app bloqueada', async () => {
    const primera = await montarConSesion('/', { api: { wompi: 'activo' } });
    primera.unmount();
    primera.api.pagosEnLinea.sembrar(REF, 'aprobado');
    render(
      <ProveedorApp entorno={{ db: primera.db, api: primera.api, demo: true }}>
        <MemoryRouter initialEntries={[`/plan?pago=${REF}&id=demo-1`]}>
          <App />
        </MemoryRouter>
      </ProveedorApp>,
    );
    await screen.findByLabelText('Tu PIN').catch(() => screen.findByText(/Escribe tu PIN/));
    await teclearPin('123456');
    await conEstado('aprobado');
  });

  it('dice de qué empresa es cuando no es la que está en uso', async () => {
    // Como en la vida real: el intento se anota con sesión abierta y al volver se pide el PIN.
    const db = dbSinLlave();
    const antes = new ServicioAcceso(db, new ApiSimulada());
    await antes.iniciarSesion('demo', '123456');
    await recordarIntento(db, { referencia: REF, org_id: 'otra', org_nombre: 'Otra (ficticia)' });
    antes.bloquear();

    const { api } = montarApp(`/plan?pago=${REF}&id=demo-1`, { db, api: { wompi: 'activo' } });
    api.pagosEnLinea.sembrar(REF, 'aprobado');
    const rpc = api.rpc.bind(api);
    api.rpc = async (nombre, args) =>
      nombre === 'estado_pago_en_linea' && args.p_org_id === 'otra'
        ? { estado: 'aprobado', monto: 179_000 }
        : rpc(nombre, args);
    api.pagos.verificar = async () => ({ estado: 'aprobado' });
    await screen.findByRole('heading', { name: /Hola/ });
    await teclearPin('123456');
    await conEstado('aprobado');
    expect(await regreso()).toHaveTextContent('Este pago es de Otra (ficticia)');
    expect(screen.getByRole('button', { name: 'Cambiar de empresa' })).toBeInTheDocument();
  });

  it('ignora una referencia que no es de Kuadra', async () => {
    await montarConSesion('/plan?pago=cualquiera&id=1', { api: { wompi: 'activo' } });
    await screen.findByRole('button', { name: BOTON });
    expect(screen.queryByTestId('regreso-pago')).not.toBeInTheDocument();
  });
});

describe('panel: en línea por revisar', () => {
  it('muestra el motivo y cierra solo con nota', async () => {
    const { api } = montarApp('/plataforma/pagos', { api: { plataforma: true } });
    await screen.findByRole('heading', { name: 'Panel de plataforma' });
    await userEvent.type(screen.getByLabelText('Correo'), 'admin@demo.example');
    await userEvent.type(screen.getByLabelText('Contraseña'), 'demo-kuadra');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar al panel' }));
    expect(await screen.findByText(/aprobó una segunda transacción/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Cerrar pago en línea de/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar pago' }));
    expect(await screen.findByText('Escribe la nota.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Nota de cierre'), 'Se devolvió en Wompi');
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar pago' }));
    expect(await screen.findByText('No hay pagos por revisar.')).toBeInTheDocument();
    expect(api.suscripcion.enLinea[0]).toMatchObject({ estado: 'cerrado' });
  });
});
