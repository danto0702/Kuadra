import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlataformaSupabase } from './plataformaSupabase';

function responder(estado: number, codigo: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ code: estado, error_code: codigo, msg: codigo }), {
          status: estado,
          headers: { 'Content-Type': 'application/json' },
        }),
    ),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('entrada al panel', () => {
  it.each([
    [400, 'invalid_credentials', 'credenciales'],
    [429, 'over_request_rate_limit', 'intentos'],
    [500, 'unexpected_failure', 'no_disponible'],
  ])(
    'con estado %i solo culpa a la contraseña si corresponde',
    async (estado, codigo, esperado) => {
      responder(estado, codigo);
      const api = new PlataformaSupabase('https://ejemplo.test', 'clave');
      await expect(api.entrar('a@b.co', 'x')).rejects.toMatchObject({ codigo: esperado });
    },
  );
});
