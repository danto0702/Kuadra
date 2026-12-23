import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { App } from '../app/App';
import { ProveedorApp } from '../app/contexto';
import { ApiSimulada } from '../datos/apiSimulada';
import type { OpcionesSimulada } from '../datos/apiSimulada';
import type { KuadraDB } from '../datos/db';
import { dbSinLlave } from '../datos/pruebas';

export function montarApp(
  ruta = '/',
  opciones: {
    api?: OpcionesSimulada;
    inactividadMs?: number;
    db?: KuadraDB;
    demo?: boolean;
  } = {},
) {
  const db = opciones.db ?? dbSinLlave();
  const api = new ApiSimulada({ clientes: 12, ...opciones.api });
  const vista = render(
    <ProveedorApp
      entorno={{ db, api, demo: opciones.demo ?? true }}
      inactividadMs={opciones.inactividadMs}
    >
      <MemoryRouter initialEntries={[ruta]}>
        <App />
      </MemoryRouter>
    </ProveedorApp>,
  );
  return { db, api, ...vista };
}

/** Monta la app y entra con la demostración: queda en la ruta con datos ficticios. */
export async function montarConSesion(ruta = '/', opciones: Parameters<typeof montarApp>[1] = {}) {
  const m = montarApp(ruta, opciones);
  await userEvent.click(await screen.findByRole('button', { name: 'Entrar a la demostración' }));
  await screen.findByRole('navigation', { name: 'Principal' }, { timeout: 5000 });
  return m;
}

export async function teclearPin(pin: string) {
  for (const d of pin) {
    await userEvent.click(screen.getByRole('button', { name: d }));
  }
}
