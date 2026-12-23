import { describe, expect, it, vi } from 'vitest';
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
