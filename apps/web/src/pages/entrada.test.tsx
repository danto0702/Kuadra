import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorApi } from '../datos/api';
import { montarApp, teclearPin } from '../test/montar';

beforeEach(() => localStorage.clear());

const PREGUNTA = '¿Cómo vas a usar Kuadra?';
const real = (ruta = '/') => montarApp(ruta, { demo: false });
const elegir = async (nombre: RegExp) =>
  userEvent.click(await screen.findByRole('button', { name: nombre }));

async function aceptar() {
  await userEvent.click(screen.getByRole('checkbox', { name: /Acepto los/ }));
  await userEvent.click(screen.getByRole('checkbox', { name: /mayor de 18/ }));
}

async function entrarConCorreo() {
  await userEvent.type(await screen.findByLabelText('Correo'), 'duena@ejemplo.test');
  await userEvent.type(screen.getByLabelText('Contraseña'), 'una-clave');
  await aceptar();
  await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
}

describe('bienvenida y selector de perfil', () => {
  it('en la primera visita presenta Kuadra, sus perfiles y los enlaces', async () => {
    real();
    expect(await screen.findByRole('heading', { name: PREGUNTA })).toBeInTheDocument();
    for (const n of [/^Dueño o administrador/, /^Supervisor/, /^Cobrador/]) {
      expect(screen.getByRole('button', { name: n })).toBeInTheDocument();
    }
    expect(screen.queryByText(/bodeguero|gota a gota/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver planes y pedir la prueba' })).toHaveAttribute(
      'href',
      '/planes',
    );
    expect(screen.getByRole('button', { name: 'Ver la demostración' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /panel de plataforma/ })).toHaveAttribute(
      'href',
      '/plataforma',
    );
    expect(screen.getByRole('link', { name: 'Aviso legal' })).toBeInTheDocument();
  });

  it.each([
    [/^Dueño o administrador/, 'admin', 'Entra a tu empresa', 'Correo'],
    [/^Supervisor/, 'supervisor', 'Entra a tus rutas', 'Usuario'],
    [/^Cobrador/, 'cobrador', 'Entra a tu ruta', 'Usuario'],
  ])('elegir %s abre su modo y se recuerda', async (nombre, clave, titulo, campo) => {
    real();
    await elegir(nombre);
    expect(screen.getByRole('heading', { name: titulo })).toBeInTheDocument();
    expect(screen.getByLabelText(campo)).toBeInTheDocument();
    expect(localStorage.getItem('kuadra.perfil')).toBe(clave);
    cleanup();
    real();
    expect(await screen.findByRole('heading', { name: titulo })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: PREGUNTA })).not.toBeInTheDocument();
  });

  it('Cambiar perfil borra la elección y vuelve a la bienvenida', async () => {
    localStorage.setItem('kuadra.perfil', 'cobrador');
    real();
    await elegir(/Cambiar perfil/);
    expect(screen.getByRole('heading', { name: PREGUNTA })).toBeInTheDocument();
    expect(localStorage.getItem('kuadra.perfil')).toBeNull();
  });

  it('?correo=1 equivale a elegir dueño, y se puede cambiar de perfil', async () => {
    real('/?correo=1');
    expect(await screen.findByLabelText('Correo')).toBeInTheDocument();
    expect(localStorage.getItem('kuadra.perfil')).toBe('admin');
    await elegir(/Cambiar perfil/);
    expect(screen.getByRole('heading', { name: PREGUNTA })).toBeInTheDocument();
  });

  it('la demostración no muestra la bienvenida', async () => {
    montarApp();
    expect(await screen.findByRole('heading', { name: 'Entra a tu ruta' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: PREGUNTA })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cambiar perfil/ })).not.toBeInTheDocument();
  });

  it('cerrar y borrar conserva el perfil elegido y la marca del tutorial', async () => {
    localStorage.setItem('kuadra.perfil', 'cobrador');
    real();
    await userEvent.type(await screen.findByLabelText('Usuario'), 'demo');
    await teclearPin('123456');
    await aceptar();
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Saltar tutorial' }));
    await userEvent.click(screen.getByRole('link', { name: 'Más' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Cerrar sesión y borrar datos de este teléfono' }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Sí, cerrar y borrar' }));
    // Las preferencias sobreviven: vuelve directo a la entrada de su perfil.
    expect(await screen.findByRole('heading', { name: 'Entra a tu ruta' })).toBeInTheDocument();
    expect(localStorage.getItem('kuadra.perfil')).toBe('cobrador');
    expect(localStorage.getItem('kuadra.tutorial')).toContain(':');
  });

  it('el aviso de datos borrados también se ve en la bienvenida', async () => {
    localStorage.setItem('kuadra.perfil', 'cobrador');
    real();
    await userEvent.type(await screen.findByLabelText('Usuario'), 'demo');
    await teclearPin('123456');
    await aceptar();
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Saltar tutorial' }));
    localStorage.removeItem('kuadra.perfil');
    await userEvent.click(screen.getByRole('link', { name: 'Más' }));
    await userEvent.click(screen.getByRole('button', { name: 'Bloquear ahora' }));
    await screen.findByRole('heading', { name: /Hola/ });
    for (let i = 0; i < 5; i += 1) {
      await teclearPin('111111');
      if (i < 4) await screen.findByText('0 de 6 dígitos', {}, { timeout: 5000 });
    }
    await screen.findByRole('heading', { name: PREGUNTA }, { timeout: 8000 });
    expect(screen.getByRole('alert')).toHaveTextContent('Borramos los datos de este teléfono');
  }, 30_000);

  it.each([
    [
      'solo_plataforma',
      'Tu correo administra la plataforma, pero no tiene una empresa en Kuadra.',
      'Ir al panel de plataforma',
      '/plataforma',
    ],
    [
      'sin_organizacion',
      'Esta cuenta todavía no está vinculada a ninguna empresa en Kuadra.',
      'Pide tu prueba de 14 días',
      '/planes',
    ],
  ])('con %s explica y enlaza a dónde seguir', async (codigo, mensaje, enlace, destino) => {
    const { api } = real('/?correo=1');
    vi.spyOn(api, 'accesoCorreo').mockRejectedValue(new ErrorApi(403, codigo, codigo));
    await entrarConCorreo();
    expect(await screen.findByRole('alert')).toHaveTextContent(mensaje);
    expect(screen.getByRole('link', { name: enlace })).toHaveAttribute('href', destino);
  });
});
