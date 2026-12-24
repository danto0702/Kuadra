import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, expect, it } from 'vitest';
import { App } from '../app/App';
import { ProveedorApp } from '../app/contexto';
import { pasosPara } from '../componentes/tutorial/pasos';
import { ApiSimulada } from '../datos/apiSimulada';
import { dbSinLlave } from '../datos/pruebas';

beforeEach(() => localStorage.clear());

function abrir() {
  const api = new ApiSimulada({ clientes: 40, jornada: true });
  render(
    <ProveedorApp
      entorno={{ db: dbSinLlave(), api, demo: true, prepararDemo: (p) => api.usarPerfil(p) }}
    >
      <MemoryRouter>
        <App />
      </MemoryRouter>
    </ProveedorApp>,
  );
}

it('se elige perfil, el tutorial abre solo y vuelve a abrir al elegir de nuevo', async () => {
  abrir();
  for (const [boton, texto] of [
    [/^Supervisor/, /Estás como supervisor/],
    [/^Cobrador/, /Estás como cobrador/],
    [/^Cobrador/, /Estás como cobrador/],
  ] as const) {
    await userEvent.click(await screen.findByRole('button', { name: boton }, { timeout: 5000 }));
    await screen.findByRole('dialog', {}, { timeout: 5000 });
    expect(screen.getByText(texto)).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('link', { name: 'Pedir mi prueba' })).toHaveAttribute(
      'href',
      '/planes',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cambiar perfil' }));
  }
  expect(await screen.findByRole('heading', { name: /Qué perfil/ })).toBeInTheDocument();
  expect(localStorage.getItem('kuadra.tutorial')).toBeNull();
});

it('el recorrido de la demostración no habla de instalar ni de recuperar el PIN', () => {
  for (const rol of ['admin', 'supervisor', 'cobrador'] as const) {
    const pasos = pasosPara(rol, false, true);
    expect(JSON.stringify(pasos)).not.toMatch(/Olvidaste|Agrégala|Instalar app/);
    expect(pasos.at(-1)?.id).toBe('prueba');
  }
});

it('la jornada empezada cuadra: ninguna cuota queda pagada de más', async () => {
  const api = new ApiSimulada({
    clientes: 40,
    bandeja: 36,
    bandejaCajaCerrada: true,
    jornada: true,
  });
  await api.acceso('demo', '123456');
  const [org] = await api.mis_contextos();
  const d = await api.descargar_ruta(org!.rutas[0]!.id);
  expect(d.cuotas.every((c) => c.pagado <= c.valor)).toBe(true);
  expect(d.pagos_sesion!.length).toBeGreaterThan(6);
  const porCliente = d.creditos.map((c) => c.cliente_id);
  expect(new Set(porCliente).size).toBeLessThan(porCliente.length);
});
