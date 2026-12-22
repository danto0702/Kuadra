import { describe, expect, it, vi } from 'vitest';
import { correoSintetico, derivarContrasena } from '../_compartido/derivar.ts';
import { manejarAcceso, type DepsAcceso } from './logica.ts';

const PEPPER = 'pepper-de-prueba-largo';
const PERFIL = '11000000-0000-4000-8000-000000000003';
const SESION = { access_token: 'a.b.c', refresh_token: 'r', expires_at: 1900000000 };

function crear(over: Partial<DepsAcceso> = {}) {
  const deps: DepsAcceso = {
    pepper: PEPPER,
    origenes: ['http://localhost:5173'],
    preparar: vi.fn(async () => ({ perfilId: PERFIL, bloqueadoHasta: null, limitadoIp: false })),
    registrar: vi.fn(async () => {}),
    iniciarSesion: vi.fn(async () => ({ ok: true as const, sesion: SESION })),
    perfil: vi.fn(async () => ({ id: PERFIL, usuario: 'jperez', nombre: 'Juan Perez' })),
    tieneMembresiaActiva: vi.fn(async () => true),
    ...over,
  };
  return deps;
}
const pedir = (cuerpo: unknown, cabeceras: Record<string, string> = {}, metodo = 'POST') =>
  new Request('http://x/kuadra-acceso', {
    method: metodo,
    headers: { 'x-forwarded-for': '1.2.3.4', ...cabeceras },
    body:
      metodo === 'POST'
        ? typeof cuerpo === 'string'
          ? cuerpo
          : JSON.stringify(cuerpo)
        : undefined,
  });
const OK = { usuario: 'jperez', pin: '123456' };

describe('kuadra-acceso', () => {
  it('200 con tokens y perfil; deriva la contrasena del contrato y reinicia el contador', async () => {
    const d = crear();
    const r = await manejarAcceso(pedir(OK), d);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      ...SESION,
      perfil: { id: PERFIL, usuario: 'jperez', nombre: 'Juan Perez' },
    });
    expect(d.iniciarSesion).toHaveBeenCalledWith(
      correoSintetico(PERFIL),
      await derivarContrasena(PEPPER, PERFIL, '123456'),
    );
    expect(d.registrar).toHaveBeenCalledWith(
      'jperez',
      expect.stringMatching(/^[0-9a-f]{64}$/),
      true,
    );
  });
  it('normaliza el usuario a minusculas', async () => {
    const d = crear();
    await manejarAcceso(pedir({ usuario: ' JPerez ', pin: '123456' }), d);
    expect(d.preparar).toHaveBeenCalledWith('jperez', expect.any(String));
  });
  it('401 credenciales y registra el fallo cuando el PIN es incorrecto', async () => {
    const d = crear({
      iniciarSesion: vi.fn(async () => ({ ok: false as const, transitorio: false })),
    });
    const r = await manejarAcceso(pedir(OK), d);
    expect(r.status).toBe(401);
    expect((await r.json()).error).toBe('credenciales');
    expect(d.registrar).toHaveBeenCalledWith('jperez', expect.any(String), false);
  });
  it('usuario inexistente: mismo 401, mismo cuerpo, registra el fallo y hace un intento equivalente', async () => {
    const mal = crear({
      iniciarSesion: vi.fn(async () => ({ ok: false as const, transitorio: false })),
    });
    const inex = crear({
      preparar: vi.fn(async () => ({ perfilId: null, bloqueadoHasta: null, limitadoIp: false })),
      iniciarSesion: vi.fn(async () => ({ ok: false as const, transitorio: false })),
    });
    const a = await manejarAcceso(pedir(OK), mal);
    const b = await manejarAcceso(pedir(OK), inex);
    expect(b.status).toBe(401);
    expect(await b.json()).toEqual(await a.json());
    expect(inex.iniciarSesion).toHaveBeenCalledTimes(1);
    expect(inex.registrar).toHaveBeenCalledWith('jperez', expect.any(String), false);
  });
  it('423 con la fecha cuando el perfil esta bloqueado, sin intentar la sesion', async () => {
    const d = crear({
      preparar: vi.fn(async () => ({
        perfilId: PERFIL,
        bloqueadoHasta: '2030-01-01T10:00:00+00:00',
        limitadoIp: false,
      })),
    });
    const r = await manejarAcceso(pedir(OK), d);
    expect(r.status).toBe(423);
    expect(await r.json()).toMatchObject({ error: 'bloqueado', hasta: '2030-01-01T10:00:00.000Z' });
    expect(d.iniciarSesion).not.toHaveBeenCalled();
  });
  it('423 si el fallo actual dispara el bloqueo', async () => {
    const preparar = vi
      .fn()
      .mockResolvedValueOnce({ perfilId: PERFIL, bloqueadoHasta: null, limitadoIp: false })
      .mockResolvedValueOnce({
        perfilId: PERFIL,
        bloqueadoHasta: '2030-01-01T10:00:00Z',
        limitadoIp: false,
      });
    const d = crear({
      preparar,
      iniciarSesion: vi.fn(async () => ({ ok: false as const, transitorio: false })),
    });
    expect((await manejarAcceso(pedir(OK), d)).status).toBe(423);
  });
  it('429 cuando la IP excede el limite', async () => {
    const d = crear({
      preparar: vi.fn(async () => ({ perfilId: PERFIL, bloqueadoHasta: null, limitadoIp: true })),
    });
    const r = await manejarAcceso(pedir(OK), d);
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBe('600');
    expect(d.iniciarSesion).not.toHaveBeenCalled();
  });
  it('503 sin contar un fallo cuando Auth no esta disponible', async () => {
    const d = crear({
      iniciarSesion: vi.fn(async () => ({ ok: false as const, transitorio: true })),
    });
    expect((await manejarAcceso(pedir(OK), d)).status).toBe(503);
    expect(d.registrar).not.toHaveBeenCalled();
  });
  it('403 cuenta_desactivada si Auth dice que el usuario esta suspendido, sin contar fallo', async () => {
    const d = crear({
      iniciarSesion: vi.fn(async () => ({
        ok: false as const,
        transitorio: false,
        desactivada: true,
      })),
    });
    const r = await manejarAcceso(pedir(OK), d);
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({
      error: 'cuenta_desactivada',
      mensaje: 'Tu cuenta está desactivada. Habla con el administrador.',
    });
    expect(d.registrar).not.toHaveBeenCalled();
  });
  it('403 cuenta_desactivada sin membresia activa, sin entregar tokens', async () => {
    const d = crear({ tieneMembresiaActiva: vi.fn(async () => false) });
    const r = await manejarAcceso(pedir(OK), d);
    expect(r.status).toBe(403);
    const cuerpo = await r.json();
    expect(cuerpo.error).toBe('cuenta_desactivada');
    expect(cuerpo).not.toHaveProperty('access_token');
  });
  it('con PIN incorrecto no se consulta la membresia', async () => {
    const d = crear({
      iniciarSesion: vi.fn(async () => ({ ok: false as const, transitorio: false })),
    });
    expect((await manejarAcceso(pedir(OK), d)).status).toBe(401);
    expect(d.tieneMembresiaActiva).not.toHaveBeenCalled();
  });
  it('400 ante formato invalido, JSON roto, campos extra o metodo equivocado, sin tocar la base', async () => {
    const d = crear();
    expect((await manejarAcceso(pedir({ usuario: 'jperez', pin: '12' }), d)).status).toBe(400);
    expect((await manejarAcceso(pedir('{roto'), d)).status).toBe(400);
    expect((await manejarAcceso(pedir({ ...OK, x: 1 }), d)).status).toBe(400);
    expect((await manejarAcceso(pedir(null, {}, 'GET'), d)).status).toBe(405);
    expect(d.preparar).not.toHaveBeenCalled();
  });
  it('500 generico si falla la base, sin detalles', async () => {
    const d = crear({
      preparar: vi.fn(async () => {
        throw new Error('detalle secreto 123456');
      }),
    });
    const r = await manejarAcceso(pedir(OK), d);
    expect(r.status).toBe(500);
    expect(JSON.stringify(await r.json())).not.toContain('secreto');
  });
  it('CORS: preflight permitido, origen ajeno rechazado, cabecera en la respuesta', async () => {
    const d = crear();
    const pre = await manejarAcceso(pedir(null, { origin: 'http://localhost:5173' }, 'OPTIONS'), d);
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const ajeno = await manejarAcceso(pedir(OK, { origin: 'https://malo.example' }), d);
    expect(ajeno.status).toBe(403);
    expect(d.preparar).not.toHaveBeenCalled();
    const ok = await manejarAcceso(pedir(OK, { origin: 'http://localhost:5173' }), d);
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });
  it('nunca escribe el PIN en los registros', async () => {
    const espias = ['log', 'info', 'warn', 'error', 'debug'].map((m) =>
      vi.spyOn(console, m as 'log').mockImplementation(() => {}),
    );
    await manejarAcceso(
      pedir(OK),
      crear({ iniciarSesion: vi.fn(async () => ({ ok: false as const, transitorio: false })) }),
    );
    await manejarAcceso(
      pedir(OK),
      crear({
        preparar: vi.fn(async () => {
          throw new Error('x');
        }),
      }),
    );
    for (const e of espias) {
      expect(JSON.stringify(e.mock.calls)).not.toContain('123456');
      e.mockRestore();
    }
  });
});
