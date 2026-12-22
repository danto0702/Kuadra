import { describe, expect, it, vi } from 'vitest';
import { correoSintetico, derivarContrasena } from '../_compartido/derivar.ts';
import { manejarUsuarios, type DepsUsuarios } from './logica.ts';
import type { Rol } from '../_compartido/validacion.ts';

const PEPPER = 'pepper-de-prueba-largo';
const ORG = '22000000-0000-4000-8000-000000000001';
const ADMIN = '11000000-0000-4000-8000-000000000001';
const COBRA = '11000000-0000-4000-8000-000000000003';
const OTRO_ADMIN = '11000000-0000-4000-8000-000000000009';
const NUEVO = '11000000-0000-4000-8000-0000000000aa';

function crear(
  over: Partial<DepsUsuarios> = {},
  miembros: Record<string, Rol> = { [ADMIN]: 'admin', [COBRA]: 'cobrador', [OTRO_ADMIN]: 'admin' },
) {
  const deps: DepsUsuarios = {
    pepper: PEPPER,
    origenes: ['http://localhost:5173'],
    usuarioDeJwt: vi.fn(async (jwt: string) =>
      jwt === 'jwt.valido.x' ? { id: ADMIN } : jwt === 'jwt.cobra.x' ? { id: COBRA } : null,
    ),
    membresia: vi.fn(async (_o: string, p: string) =>
      miembros[p] ? { rol: miembros[p], activo: true } : null,
    ),
    soloLectura: vi.fn(async () => false),
    perfilPorUsuario: vi.fn(async () => null),
    perfilPorId: vi.fn(async (id: string) => ({ id, usuario: 'cobra.a1' })),
    crearAuth: vi.fn(async () => ({ id: NUEVO })),
    actualizarAuth: vi.fn(async () => true),
    borrarAuth: vi.fn(async () => {}),
    insertarPerfil: vi.fn(async () => 'ok' as const),
    borrarPerfil: vi.fn(async () => {}),
    insertarMembresia: vi.fn(async () => 'ok' as const),
    auditar: vi.fn(async () => {}),
    reiniciarBloqueo: vi.fn(async () => {}),
    marcarSesionesRevocadas: vi.fn(async () => {}),
    revocarSesiones: vi.fn(async () => true),
    preparar: vi.fn(async () => ({ bloqueadoHasta: null, limitadoIp: false })),
    registrar: vi.fn(async () => {}),
    verificarCredenciales: vi.fn(async () => 'ok' as const),
    ...over,
  };
  return deps;
}
const pedir = (
  cuerpo: unknown,
  jwt: string | null = 'jwt.valido.x',
  cab: Record<string, string> = {},
) =>
  new Request('http://x/kuadra-usuarios', {
    method: 'POST',
    headers: { ...(jwt ? { authorization: `Bearer ${jwt}` } : {}), ...cab },
    body: JSON.stringify(cuerpo),
  });
const CREAR = {
  accion: 'crear',
  org_id: ORG,
  usuario: 'maria',
  nombre: 'Maria Gomez',
  rol: 'cobrador',
  pin: '123456',
};

describe('kuadra-usuarios: autenticacion', () => {
  it('401 sin cabecera o con JWT invalido', async () => {
    const d = crear();
    expect((await manejarUsuarios(pedir(CREAR, null), d)).status).toBe(401);
    expect((await manejarUsuarios(pedir(CREAR, 'jwt.malo.x'), d)).status).toBe(401);
    expect(d.crearAuth).not.toHaveBeenCalled();
  });
  it('403 si quien llama no es admin de la organizacion', async () => {
    const d = crear();
    const r = await manejarUsuarios(pedir(CREAR, 'jwt.cobra.x'), d);
    expect(r.status).toBe(403);
    expect(d.crearAuth).not.toHaveBeenCalled();
  });
  it('403 si la membresia esta inactiva (o la organizacion suspendida)', async () => {
    const d = crear({ membresia: vi.fn(async () => ({ rol: 'admin' as const, activo: false })) });
    expect((await manejarUsuarios(pedir(CREAR), d)).status).toBe(403);
  });
  it('400 con cuerpo invalido', async () => {
    const d = crear();
    expect((await manejarUsuarios(pedir({ ...CREAR, pin: '12' }), d)).status).toBe(400);
    expect((await manejarUsuarios(pedir({ accion: 'x' }), d)).status).toBe(400);
  });
});

describe('kuadra-usuarios: crear', () => {
  it('usuario nuevo: crea en Auth con correo y contrasena derivados, perfil y membresia', async () => {
    const d = crear();
    const r = await manejarUsuarios(pedir(CREAR), d);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ perfil_id: NUEVO, existente: false });
    expect(d.actualizarAuth).toHaveBeenCalledWith(NUEVO, {
      correo: correoSintetico(NUEVO),
      contrasena: await derivarContrasena(PEPPER, NUEVO, '123456'),
    });
    expect(d.insertarPerfil).toHaveBeenCalledWith({
      id: NUEVO,
      usuario: 'maria',
      nombre: 'Maria Gomez',
      telefono: null,
    });
    expect(d.insertarMembresia).toHaveBeenCalledWith(ORG, NUEVO, 'cobrador');
    expect(d.auditar).toHaveBeenCalled();
  });
  it('usuario existente: solo agrega la membresia y no cambia el PIN', async () => {
    const d = crear({ perfilPorUsuario: vi.fn(async () => ({ id: NUEVO })) });
    const r = await manejarUsuarios(pedir(CREAR), d);
    expect(await r.json()).toEqual({ perfil_id: NUEVO, existente: true });
    expect(d.crearAuth).not.toHaveBeenCalled();
    expect(d.actualizarAuth).not.toHaveBeenCalled();
    expect(d.insertarMembresia).toHaveBeenCalledWith(ORG, NUEVO, 'cobrador');
  });
  it('409 si ya es miembro de la organizacion', async () => {
    const d = crear({ perfilPorUsuario: vi.fn(async () => ({ id: COBRA })) });
    expect((await manejarUsuarios(pedir(CREAR), d)).status).toBe(409);
  });
  it('limpia el usuario de Auth si falla el perfil', async () => {
    const d = crear({ insertarPerfil: vi.fn(async () => 'error' as const) });
    const r = await manejarUsuarios(pedir(CREAR), d);
    expect(r.status).toBe(500);
    expect(d.borrarAuth).toHaveBeenCalledWith(NUEVO);
    expect(d.insertarMembresia).not.toHaveBeenCalled();
  });
  it('limpia perfil y Auth si falla la membresia', async () => {
    const d = crear({ insertarMembresia: vi.fn(async () => 'error' as const) });
    expect((await manejarUsuarios(pedir(CREAR), d)).status).toBe(500);
    expect(d.borrarPerfil).toHaveBeenCalledWith(NUEVO);
    expect(d.borrarAuth).toHaveBeenCalledWith(NUEVO);
  });
  it('limpia Auth si falla fijar correo y contrasena', async () => {
    const d = crear({ actualizarAuth: vi.fn(async () => false) });
    expect((await manejarUsuarios(pedir(CREAR), d)).status).toBe(502);
    expect(d.borrarAuth).toHaveBeenCalledWith(NUEVO);
    expect(d.insertarPerfil).not.toHaveBeenCalled();
  });
  it('carrera por usuario duplicado: descarta el nuevo y reutiliza el existente', async () => {
    const perfilPorUsuario = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: OTRO_ADMIN });
    const d = crear(
      { perfilPorUsuario, insertarPerfil: vi.fn(async () => 'duplicado' as const) },
      { [ADMIN]: 'admin' },
    );
    const r = await manejarUsuarios(pedir(CREAR), d);
    expect(await r.json()).toEqual({ perfil_id: OTRO_ADMIN, existente: true });
    expect(d.borrarAuth).toHaveBeenCalledWith(NUEVO);
    expect(d.insertarMembresia).toHaveBeenCalledWith(ORG, OTRO_ADMIN, 'cobrador');
  });
  it('no deja pasar el PIN a los registros ni a la respuesta', async () => {
    const r = await manejarUsuarios(pedir(CREAR), crear());
    expect(JSON.stringify(await r.json())).not.toContain('123456');
  });
});

describe('kuadra-usuarios: cambiar_pin', () => {
  const ACC = { accion: 'cambiar_pin', org_id: ORG, perfil_id: COBRA, pin: '654321' };
  it('el admin cambia el PIN de un miembro y se reinicia el bloqueo', async () => {
    const d = crear();
    expect((await manejarUsuarios(pedir(ACC), d)).status).toBe(200);
    expect(d.actualizarAuth).toHaveBeenCalledWith(COBRA, {
      contrasena: await derivarContrasena(PEPPER, COBRA, '654321'),
    });
    expect(d.reiniciarBloqueo).toHaveBeenCalledWith(COBRA);
  });
  it('404 si la persona no es miembro; 403 si es otro admin; 400 si es el propio admin sin pin_actual', async () => {
    expect((await manejarUsuarios(pedir({ ...ACC, perfil_id: NUEVO }), crear())).status).toBe(404);
    expect((await manejarUsuarios(pedir({ ...ACC, perfil_id: OTRO_ADMIN }), crear())).status).toBe(
      403,
    );
    expect((await manejarUsuarios(pedir({ ...ACC, perfil_id: ADMIN }), crear())).status).toBe(400);
  });
  it('un cobrador no puede cambiar el PIN de otros', async () => {
    expect((await manejarUsuarios(pedir(ACC, 'jwt.cobra.x'), crear())).status).toBe(403);
  });
  it('cambio propio: verifica el PIN actual, cuenta el intento y actualiza', async () => {
    const d = crear();
    const r = await manejarUsuarios(
      pedir({ accion: 'cambiar_pin', pin_actual: '123456', pin: '654321' }, 'jwt.cobra.x'),
      d,
    );
    expect(r.status).toBe(200);
    expect(d.verificarCredenciales).toHaveBeenCalledWith(
      correoSintetico(COBRA),
      await derivarContrasena(PEPPER, COBRA, '123456'),
    );
    expect(d.registrar).toHaveBeenCalledWith('cobra.a1', expect.any(String), true);
    expect(d.actualizarAuth).toHaveBeenCalledWith(COBRA, {
      contrasena: await derivarContrasena(PEPPER, COBRA, '654321'),
    });
  });
  it('cambio propio con PIN actual incorrecto: 401, fallo registrado, sin cambios', async () => {
    const d = crear({ verificarCredenciales: vi.fn(async () => 'invalido' as const) });
    const r = await manejarUsuarios(
      pedir({ accion: 'cambiar_pin', pin_actual: '000000', pin: '654321' }, 'jwt.cobra.x'),
      d,
    );
    expect(r.status).toBe(401);
    expect(d.registrar).toHaveBeenCalledWith('cobra.a1', expect.any(String), false);
    expect(d.actualizarAuth).not.toHaveBeenCalled();
  });
  it('cambio propio bloqueado: 423', async () => {
    const d = crear({
      preparar: vi.fn(async () => ({ bloqueadoHasta: '2030-01-01T00:00:00Z', limitadoIp: false })),
    });
    const r = await manejarUsuarios(
      pedir({ accion: 'cambiar_pin', pin_actual: '123456', pin: '654321' }, 'jwt.cobra.x'),
      d,
    );
    expect(r.status).toBe(423);
    expect(d.verificarCredenciales).not.toHaveBeenCalled();
  });
});

describe('kuadra-usuarios: cerrar_sesiones', () => {
  const ACC = { accion: 'cerrar_sesiones', org_id: ORG, perfil_id: COBRA };
  it('marca la revocacion y revoca los tokens', async () => {
    const d = crear();
    expect((await manejarUsuarios(pedir(ACC), d)).status).toBe(200);
    expect(d.marcarSesionesRevocadas).toHaveBeenCalledWith(COBRA);
    expect(d.revocarSesiones).toHaveBeenCalledWith(COBRA, correoSintetico(COBRA));
  });
  it('502 revocacion_parcial si no se pudieron cerrar los tokens (la marca queda)', async () => {
    const d = crear({ revocarSesiones: vi.fn(async () => false) });
    const r = await manejarUsuarios(pedir(ACC), d);
    expect(r.status).toBe(502);
    expect((await r.json()).error).toBe('revocacion_parcial');
    expect(d.marcarSesionesRevocadas).toHaveBeenCalled();
  });
  it('403 sobre otro admin; 404 sobre quien no es miembro; 403 si no eres admin', async () => {
    expect((await manejarUsuarios(pedir({ ...ACC, perfil_id: OTRO_ADMIN }), crear())).status).toBe(
      403,
    );
    expect((await manejarUsuarios(pedir({ ...ACC, perfil_id: NUEVO }), crear())).status).toBe(404);
    expect((await manejarUsuarios(pedir(ACC, 'jwt.cobra.x'), crear())).status).toBe(403);
  });
});

describe('kuadra-usuarios: suscripcion vencida', () => {
  it('402 sin crear nada en Auth', async () => {
    const d = crear({ soloLectura: vi.fn(async () => true) });
    const r = await manejarUsuarios(pedir(CREAR), d);
    expect(r.status).toBe(402);
    expect((await r.json()).error).toBe('suscripcion_vencida');
    expect(d.crearAuth).not.toHaveBeenCalled();
    expect(d.insertarMembresia).not.toHaveBeenCalled();
  });
  it('si vence a mitad de camino, 402 y no deja cuentas huerfanas', async () => {
    const d = crear({ insertarMembresia: vi.fn(async () => 'suscripcion_vencida' as const) });
    const r = await manejarUsuarios(pedir(CREAR), d);
    expect(r.status).toBe(402);
    expect(d.borrarPerfil).toHaveBeenCalledWith(NUEVO);
    expect(d.borrarAuth).toHaveBeenCalledWith(NUEVO);
  });
  it('a una persona que ya existia no se le borra la cuenta', async () => {
    const d = crear({
      perfilPorUsuario: vi.fn(async () => ({ id: NUEVO })),
      insertarMembresia: vi.fn(async () => 'suscripcion_vencida' as const),
    });
    expect((await manejarUsuarios(pedir(CREAR), d)).status).toBe(402);
    expect(d.borrarAuth).not.toHaveBeenCalled();
  });
  it('cambiar PIN y cerrar sesiones siguen permitidos', async () => {
    const d = crear({ soloLectura: vi.fn(async () => true) });
    const cuerpo = { org_id: ORG, perfil_id: COBRA };
    const pin = await manejarUsuarios(
      pedir({ accion: 'cambiar_pin', ...cuerpo, pin: '654321' }),
      d,
    );
    const cierre = await manejarUsuarios(pedir({ accion: 'cerrar_sesiones', ...cuerpo }), d);
    expect([pin.status, cierre.status]).toEqual([200, 200]);
  });
});
