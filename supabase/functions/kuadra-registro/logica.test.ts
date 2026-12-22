import { describe, expect, it, vi } from 'vitest';
import {
  generarToken,
  hashToken,
  manejarRegistro,
  parsearSolicitud,
  type DepsRegistro,
} from './logica.ts';

const UID = '11000000-0000-4000-8000-000000000001';
const ORG = '22000000-0000-4000-8000-000000000001';
const SOL = '33000000-0000-4000-8000-000000000001';
const TOKEN = 'a'.repeat(43);
const SOLICITUD = {
  persona: 'Ana Gomez',
  empresa: 'Nueva SAS',
  correo: 'Ana@Ejemplo.co',
  telefono: '300 123 4567',
  rutas: 3,
  plan: 'negocio',
  autoriza_datos: true,
  mayor_edad: true,
  politica_version: '2026-12',
  sitio: '',
};
const ACTIVAR = {
  accion: 'activar',
  token: TOKEN,
  contrasena: 'una-clave-larga',
  usuario: 'Ana.Gomez',
  persona: 'Ana Gomez',
  version_terminos: 'v1',
  acepta: true,
};

function falsas(cambios: Partial<DepsRegistro> = {}) {
  const deps = {
    pepper: 'pepper-de-pruebas-0123456789',
    origenes: ['https://kuadra.example'],
    limitar: vi.fn(async () => false),
    planes: vi.fn(async () => ({ planes: [], contacto: {} })),
    solicitar: vi.fn(async () => {}),
    usuarioDeJwt: vi.fn(async (jwt: string) => (jwt === 'bueno' ? { id: UID } : null)),
    enlaceActivacion: vi.fn(async () => ({
      ok: true as const,
      valor: { vence: '2027-01-01T00:00:00Z', correo: 'ana@ejemplo.co' },
    })),
    consultar: vi.fn(async () => ({
      empresa: 'Nueva SAS',
      persona: 'Ana',
      correo: 'ana@ejemplo.co',
      cuenta_existente: false,
      cuenta_confirmada: false,
    })),
    crearCuenta: vi.fn(async () => ({ ok: true as const, id: UID })),
    borrarCuenta: vi.fn(async () => {}),
    activar: vi.fn(async () => ({ ok: true as const, valor: ORG })),
    destinoClave: vi.fn(async () => ({ ok: true as const, valor: UID })),
    cuenta: vi.fn(async () => ({ correo: 'ana@ejemplo.co', exclusiva: true })),
    enlaceClave: vi.fn(async () => ({ ok: true as const, valor: '2027-01-01T00:00:00Z' })),
    consumirClave: vi.fn(async (): Promise<string | null> => UID),
    liberarClave: vi.fn(async () => {}),
    cambiarContrasena: vi.fn(async () => true),
    cerrarSesiones: vi.fn(async () => true),
  } satisfies DepsRegistro;
  return Object.assign(deps, cambios) as typeof deps;
}

async function llamar(
  deps: DepsRegistro,
  cuerpo: unknown,
  cabeceras: Record<string, string> = {},
  metodo = 'POST',
) {
  const res = await manejarRegistro(
    new Request('https://x/kuadra-registro', {
      method: metodo,
      headers: { 'cf-connecting-ip': '1.2.3.4', ...cabeceras },
      body: metodo === 'POST' ? JSON.stringify(cuerpo) : null,
    }),
    deps,
  );
  const texto = await res.text();
  return { res, estado: res.status, cuerpo: texto ? JSON.parse(texto) : null };
}

const conSesion = { authorization: 'Bearer bueno' };

describe('generales', () => {
  it('token aleatorio de 32 bytes y hash SHA-256', async () => {
    expect(generarToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generarToken()).not.toBe(generarToken());
    expect(await hashToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('CORS por lista, metodo y accion desconocida', async () => {
    const deps = falsas();
    expect(
      (await llamar(deps, { accion: 'planes' }, { origin: 'https://mal.example' })).estado,
    ).toBe(403);
    const ok = await llamar(deps, { accion: 'planes' }, { origin: 'https://kuadra.example' });
    expect(ok.res.headers.get('access-control-allow-origin')).toBe('https://kuadra.example');
    expect((await llamar(deps, null, {}, 'GET')).estado).toBe(405);
    expect((await llamar(deps, { accion: 'otra' })).estado).toBe(400);
    expect((await llamar(deps, [1])).estado).toBe(400);
  });

  it('un error inesperado no filtra detalles', async () => {
    const deps = falsas({
      planes: vi.fn(async () => {
        throw new Error('secreto');
      }),
    });
    const r = await llamar(deps, { accion: 'planes' });
    expect(r.estado).toBe(500);
    expect(JSON.stringify(r.cuerpo)).not.toContain('secreto');
  });
});

describe('solicitar', () => {
  it('normaliza el correo, hashea la IP y responde ok', async () => {
    const deps = falsas();
    const r = await llamar(deps, { accion: 'solicitar', ...SOLICITUD });
    expect(r.cuerpo).toEqual({ ok: true });
    const [datos, ip] = deps.solicitar.mock.calls[0] as unknown as [{ correo: string }, string];
    expect(datos.correo).toBe('ana@ejemplo.co');
    expect(ip).toMatch(/^[0-9a-f]{64}$/);
  });

  it('la trampa para robots responde igual y no guarda', async () => {
    const deps = falsas();
    const r = await llamar(deps, { accion: 'solicitar', ...SOLICITUD, sitio: 'http://spam' });
    expect(r.cuerpo).toEqual({ ok: true });
    expect(deps.solicitar).not.toHaveBeenCalled();
  });

  it('limite por IP', async () => {
    const deps = falsas({ limitar: vi.fn(async () => true) });
    expect((await llamar(deps, { accion: 'solicitar', ...SOLICITUD })).estado).toBe(429);
    expect(deps.solicitar).not.toHaveBeenCalled();
  });

  it('exige autorizaciones y datos validos', () => {
    expect(parsearSolicitud(SOLICITUD)).not.toBeNull();
    for (const malo of [
      { autoriza_datos: false },
      { mayor_edad: 'si' },
      { correo: 'sin-arroba' },
      { telefono: 'abc' },
      { rutas: 0 },
      { rutas: 1.5 },
      { persona: ' ' },
      { extra: 1 },
    ])
      expect(parsearSolicitud({ ...SOLICITUD, ...malo })).toBeNull();
  });
});

describe('enlace', () => {
  const pedir = { accion: 'enlace', solicitud_id: SOL };

  it('exige sesion', async () => {
    const deps = falsas();
    expect((await llamar(deps, pedir)).estado).toBe(401);
    expect((await llamar(deps, pedir, { authorization: 'Bearer malo' })).estado).toBe(401);
    expect(deps.enlaceActivacion).not.toHaveBeenCalled();
  });

  it('devuelve el token y guarda solo su hash', async () => {
    const deps = falsas();
    const r = await llamar(deps, pedir, conSesion);
    expect(r.estado).toBe(200);
    expect(deps.enlaceActivacion).toHaveBeenCalledWith(UID, SOL, await hashToken(r.cuerpo.token));
    expect(r.cuerpo.correo).toBe('ana@ejemplo.co');
  });

  it('quien no es de plataforma recibe 403', async () => {
    const deps = falsas({
      enlaceActivacion: vi.fn(async () => ({ ok: false as const, codigo: '42501' })),
    });
    expect((await llamar(deps, pedir, conSesion)).estado).toBe(403);
  });
});

describe('consultar', () => {
  it('devuelve la invitacion buscando por hash', async () => {
    const deps = falsas();
    const r = await llamar(deps, { accion: 'consultar', token: TOKEN });
    expect(r.cuerpo).toEqual({
      empresa: 'Nueva SAS',
      persona: 'Ana',
      correo: 'ana@ejemplo.co',
      cuenta_existente: false,
      cuenta_confirmada: false,
    });
    expect(deps.consultar).toHaveBeenCalledWith(await hashToken(TOKEN));
  });

  it('410 si no sirve o tiene mal formato, y 429 por IP', async () => {
    const deps = falsas({ consultar: vi.fn(async () => null) });
    expect((await llamar(deps, { accion: 'consultar', token: TOKEN })).estado).toBe(410);
    expect((await llamar(deps, { accion: 'consultar', token: 'corto' })).estado).toBe(410);
    const limitada = falsas({ limitar: vi.fn(async () => true) });
    expect((await llamar(limitada, { accion: 'consultar', token: TOKEN })).estado).toBe(429);
  });
});

describe('activar', () => {
  it('crea la cuenta y activa', async () => {
    const deps = falsas();
    const r = await llamar(deps, ACTIVAR);
    expect(r.cuerpo).toEqual({ ok: true, correo: 'ana@ejemplo.co' });
    expect(deps.activar).toHaveBeenCalledWith(
      await hashToken(TOKEN),
      UID,
      'ana.gomez',
      'Ana Gomez',
      'v1',
    );
    expect(deps.borrarCuenta).not.toHaveBeenCalled();
  });

  it('con cuenta existente responde 409 sin tocar nada', async () => {
    const deps = falsas({
      consultar: vi.fn(async () => ({
        empresa: 'E',
        persona: 'P',
        correo: 'ana@ejemplo.co',
        cuenta_existente: true,
        cuenta_confirmada: true,
      })),
    });
    const r = await llamar(deps, ACTIVAR);
    expect(r.cuerpo.error).toBe('cuenta_existente');
    expect(deps.crearCuenta).not.toHaveBeenCalled();
    expect(deps.borrarCuenta).not.toHaveBeenCalled();
  });

  it('si Auth dice que el correo existe, no borra ninguna cuenta', async () => {
    const deps = falsas({
      crearCuenta: vi.fn(async () => ({ ok: false as const, existe: true })) as never,
    });
    expect((await llamar(deps, ACTIVAR)).estado).toBe(409);
    expect(deps.activar).not.toHaveBeenCalled();
    expect(deps.borrarCuenta).not.toHaveBeenCalled();
  });

  it.each([
    ['23505', 409],
    ['P0002', 410],
    ['22023', 400],
    ['XX000', 500],
  ])('si la activacion falla (%s) borra la cuenta recien creada', async (codigo, estado) => {
    const deps = falsas({ activar: vi.fn(async () => ({ ok: false as const, codigo })) });
    expect((await llamar(deps, ACTIVAR)).estado).toBe(estado);
    expect(deps.borrarCuenta).toHaveBeenCalledExactlyOnceWith(UID);
  });

  it('tambien la borra si la llamada se cae', async () => {
    const deps = falsas({
      activar: vi.fn(async () => {
        throw new Error('red');
      }),
    });
    expect((await llamar(deps, ACTIVAR)).estado).toBe(500);
    expect(deps.borrarCuenta).toHaveBeenCalledExactlyOnceWith(UID);
  });

  it('valida contrasena, aceptacion y usuario antes de crear nada', async () => {
    const deps = falsas();
    for (const malo of [
      { contrasena: '123456789' },
      { contrasena: 'x'.repeat(73) },
      { acepta: false },
      { usuario: 'a' },
    ])
      expect((await llamar(deps, { ...ACTIVAR, ...malo })).estado).toBe(400);
    expect(deps.crearCuenta).not.toHaveBeenCalled();
  });

  it('limite por IP', async () => {
    const deps = falsas({ limitar: vi.fn(async () => true) });
    expect((await llamar(deps, ACTIVAR)).estado).toBe(429);
    expect(deps.consultar).not.toHaveBeenCalled();
  });
});

describe('contrasena del administrador', () => {
  const pedir = { accion: 'enlace_clave', org_id: ORG };
  const cambiar = { accion: 'cambiar_clave', token: TOKEN, contrasena: 'otra-clave-larga' };

  it('genera el enlace solo para cuentas exclusivas', async () => {
    const deps = falsas();
    const r = await llamar(deps, pedir, conSesion);
    expect(deps.enlaceClave).toHaveBeenCalledWith(UID, ORG, await hashToken(r.cuerpo.token));
    const compartida = falsas({
      cuenta: vi.fn(async () => ({ correo: 'a@b.co', exclusiva: false })),
    });
    expect((await llamar(compartida, pedir, conSesion)).estado).toBe(409);
    expect(compartida.enlaceClave).not.toHaveBeenCalled();
    expect((await llamar(deps, pedir)).estado).toBe(401);
  });

  it('cambia la contrasena y cierra sesiones', async () => {
    const deps = falsas();
    expect((await llamar(deps, cambiar)).cuerpo).toEqual({ ok: true });
    expect(deps.cambiarContrasena).toHaveBeenCalledWith(UID, 'otra-clave-larga');
    expect(deps.cerrarSesiones).toHaveBeenCalledWith('ana@ejemplo.co', 'otra-clave-larga');
  });

  it('enlace usado: 410; cuenta compartida: 409; fallo de Auth: libera el enlace', async () => {
    const usado = falsas({ consumirClave: vi.fn(async () => null) });
    expect((await llamar(usado, cambiar)).estado).toBe(410);
    const compartida = falsas({
      cuenta: vi.fn(async () => ({ correo: 'a@b.co', exclusiva: false })),
    });
    expect((await llamar(compartida, cambiar)).estado).toBe(409);
    expect(compartida.cambiarContrasena).not.toHaveBeenCalled();
    const caida = falsas({ cambiarContrasena: vi.fn(async () => false) });
    expect((await llamar(caida, cambiar)).estado).toBe(502);
    expect(caida.liberarClave).toHaveBeenCalledWith(await hashToken(TOKEN));
  });
});
