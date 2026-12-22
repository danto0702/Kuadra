import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLAVE_PUBLICABLE as CLAVE_APP, URL_SUPABASE as URL_APP } from '../datos/apiSupabase';
import { errorDeActivacion } from './activacion';
import { ahorroAnual, pedirPlanes } from './api';
import { CLAVE_PUBLICABLE, numeroWhatsApp, URL_SUPABASE } from './config';
import { PaginaActivar } from './PaginaActivar';
import { PaginaPlanes } from './PaginaPlanes';
import { rutaPublica } from './rutas';
import { tomarToken } from './token';

const PLAN = {
  codigo: 'negocio',
  nombre: 'Negocio',
  rutas_incluidas: 3,
  precio_mensual: 179000,
  precio_anual: 1790000,
  precio_ruta_adicional: 55000,
  soporte_prioritario: false,
  ayuda_inicial: false,
  recomendado: true,
};

function responder(...respuestas: Array<[number, unknown]>) {
  const falso = vi.fn<typeof fetch>();
  for (const [estado, cuerpo] of respuestas) {
    falso.mockResolvedValueOnce(new Response(JSON.stringify(cuerpo), { status: estado }));
  }
  vi.stubGlobal('fetch', falso);
  return falso;
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('páginas públicas', () => {
  it('usa el mismo proyecto que la app', () => {
    expect([URL_SUPABASE, CLAVE_PUBLICABLE]).toEqual([URL_APP, CLAVE_APP]);
  });

  it('reconoce solo sus rutas', () => {
    expect(['/planes', '/activar/', '/clave'].map(rutaPublica)).toEqual([
      '/planes',
      '/activar',
      '/clave',
    ]);
    expect(['/', '/plataforma', '/planes/otra', '/terminos/'].map(rutaPublica)).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it('toma el token del fragmento y lo borra de la dirección', () => {
    window.history.replaceState(null, '', '/activar#t=abc');
    expect(tomarToken()).toBe('abc');
    expect(window.location.href).not.toContain('abc');
    expect(tomarToken()).toBeNull();
  });

  it('calcula el ahorro anual sin negativos y arma el número de WhatsApp', () => {
    expect(ahorroAnual(PLAN)).toBe(358000);
    expect(ahorroAnual({ precio_mensual: 10, precio_anual: 200 })).toBe(0);
    expect(numeroWhatsApp('300 000 0000')).toBe('573000000000');
    expect(numeroWhatsApp('+57 312 388 5012')).toBe('573123885012');
  });

  it('no acepta precios que no sean enteros ni una lista vacía', async () => {
    responder([200, { planes: [{ ...PLAN, precio_mensual: 1.5 }] }]);
    await expect(pedirPlanes()).rejects.toThrow();
  });

  it('distingue los errores de la activación con cuenta existente', () => {
    expect(['P0002', '23505', '42501', 'XX'].map((c) => errorDeActivacion(c).estado)).toEqual([
      410, 409, 403, 500,
    ]);
  });

  it('sin servicio muestra contacto y ningún precio', async () => {
    responder([500, { error: 'interno' }]);
    render(<PaginaPlanes />);
    expect(await screen.findByText('No pudimos cargar los precios.')).toBeInTheDocument();
    expect(screen.queryByText(/\$\s?\d/)).not.toBeInTheDocument();
  });

  it('el formulario nace sin casillas marcadas y no envía si faltan datos', async () => {
    const falso = responder([200, { planes: [PLAN], contacto: {} }]);
    render(<PaginaPlanes />);
    await screen.findByRole('heading', { name: 'Negocio' });
    expect(screen.getByRole('checkbox', { name: /Autorizo/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /mayor de 18/ })).not.toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }));
    expect(screen.getByText('Revisa los campos marcados.')).toBeInTheDocument();
    expect(screen.getByLabelText('Tu nombre')).toHaveFocus();
    expect(falso).toHaveBeenCalledTimes(1);
  });

  it('activar avisa cuando el enlace ya no sirve', async () => {
    responder([410, { error: 'enlace_no_valido' }]);
    render(<PaginaActivar token="abc" />);
    expect(await screen.findByRole('heading', { name: 'El enlace ya no sirve' })).toBeVisible();
  });
});
