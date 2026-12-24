import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiSupabase } from './apiSupabase';

const SESION = { access_token: 'a', refresh_token: 'r', user: { id: 'u' } };

/** Cuenta que entra con correo pero no tiene empresa en Kuadra. */
function sinEmpresa(plataforma: () => Promise<{ data: unknown; error: unknown; status: number }>) {
  const api = new ApiSupabase('http://localhost:9', 'clave');
  const signOut = vi.fn().mockResolvedValue({ error: null });
  const rpc = vi.fn(plataforma);
  Object.defineProperty(api, 'cliente', {
    value: {
      auth: {
        signInWithPassword: async () => ({ data: { session: SESION }, error: null }),
        signOut,
      },
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      }),
      rpc,
    },
  });
  return { api, rpc, signOut };
}

const responde = (data: unknown) => async () => ({ data, error: null, status: 200 });

describe('entrada con correo sin empresa', () => {
  it.each([
    ['administra la plataforma', responde(true), 'solo_plataforma'],
    ['no la administra', responde(false), 'sin_organizacion'],
    [
      'falla la consulta',
      async () => ({ data: null, error: { message: 'x' }, status: 500 }),
      'sin_organizacion',
    ],
  ])('cuando %s', async (_, respuesta, codigo) => {
    const { api, rpc, signOut } = sinEmpresa(respuesta);
    await expect(api.accesoCorreo('a@b.test', 'clave')).rejects.toMatchObject({
      estado: 403,
      codigo,
    });
    expect(rpc).toHaveBeenCalledWith('es_plataforma_admin', {});
    // Primero se consulta, con la sesión abierta; después se cierra.
    expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(signOut.mock.invocationCallOrder[0]!);
  });
});

/** Cliente de Auth falso: con o sin sesión guardada, y lo que respondan renovar y entregar. */
function conAuth(haySesion: boolean, respuesta: { status?: number } | null) {
  const api = new ApiSupabase('http://localhost:9', 'clave');
  const resultado = async () => ({
    data: { session: respuesta ? null : SESION },
    error: respuesta ? { message: 'x', status: respuesta.status } : null,
  });
  const auth = {
    getSession: async () => ({ data: { session: haySesion ? SESION : null } }),
    refreshSession: vi.fn(resultado),
    setSession: vi.fn(resultado),
    signOut: async () => ({ error: null }),
  };
  Object.defineProperty(api, 'cliente', { value: { auth } });
  return { api, auth };
}

describe('refrescar la sesión', () => {
  it.each([400, 401, 403])('con %i la sesión está muerta', async (status) => {
    await expect(conAuth(true, { status }).api.refrescarSesion()).resolves.toBeNull();
  });

  it.each([0, 429, 500, 503])('con %i no se sabe: lanza', async (status) => {
    await expect(conAuth(true, { status }).api.refrescarSesion()).rejects.toMatchObject({
      estado: status,
    });
  });

  it('si al desbloquear no había red, vuelve a entregar los tokens guardados', async () => {
    const { api, auth } = conAuth(false, null);
    await expect(api.refrescarSesion()).resolves.toBeNull();
    await api.establecerSesion({ access_token: 'a', refresh_token: 'r' });
    await expect(api.refrescarSesion()).resolves.toMatchObject({ access_token: 'a' });
    expect(auth.refreshSession).not.toHaveBeenCalled();
    await api.cerrarSesion();
    await expect(api.refrescarSesion()).resolves.toBeNull();
  });
});

describe('sesión revocada', () => {
  afterEach(() => vi.unstubAllGlobals());
  const llamar = () => new ApiSupabase('http://x', 'clave').sesionRevocada('p', '2026-01-01');

  it('pregunta solo con la clave publicable', async () => {
    const pedir = vi.fn<typeof fetch>(async () => new Response('true'));
    vi.stubGlobal('fetch', pedir);
    await expect(llamar()).resolves.toBe(true);
    const [url, opciones] = pedir.mock.calls[0]!;
    expect(url).toBe('http://x/rest/v1/rpc/sesion_revocada');
    expect(opciones?.headers).toEqual({
      'Content-Type': 'application/json',
      'Content-Profile': 'kuadra',
      apikey: 'clave',
    });
  });

  it.each([
    ['la función no existe', async () => new Response('{}', { status: 404 }), 404],
    ['sin red', async () => Promise.reject(new TypeError('red')), 0],
  ])('cuando %s no se sabe', async (_n, respuesta, estado) => {
    vi.stubGlobal('fetch', vi.fn(respuesta));
    await expect(llamar()).rejects.toMatchObject({ estado });
  });
});
