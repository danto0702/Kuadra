import { describe, expect, it } from 'vitest';
import { evaluarCors, origenesPermitidos } from './cors.ts';
import { correoSintetico, derivarContrasena, hashIp, ipDeCabeceras } from './derivar.ts';
import { leerJson } from './http.ts';
import { normalizarUsuario, parsearAcceso, parsearUsuarios } from './validacion.ts';

const ORG = '22000000-0000-4000-8000-000000000001';
const PERFIL = '11000000-0000-4000-8000-000000000003';

describe('derivacion de credenciales', () => {
  it('coincide con el vector conocido (openssl dgst -sha256 -hmac)', async () => {
    const c = await derivarContrasena(
      'pepper-de-prueba',
      'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      '123456',
    );
    expect(c).toBe('9ddvAyb3XbSAy3B2vs_ZDztabtGccmjH8QAh8p0ZyTc');
  });
  it('es base64url sin relleno, determinista y depende del pepper, del perfil y del PIN', async () => {
    const a = await derivarContrasena('p'.repeat(16), PERFIL, '000000');
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await derivarContrasena('p'.repeat(16), PERFIL, '000000')).toBe(a);
    expect(await derivarContrasena('q'.repeat(16), PERFIL, '000000')).not.toBe(a);
    expect(await derivarContrasena('p'.repeat(16), PERFIL, '000001')).not.toBe(a);
    expect(await derivarContrasena('p'.repeat(16), ORG, '000000')).not.toBe(a);
  });
  it('el correo sintetico sigue el contrato', () => {
    expect(correoSintetico(PERFIL.toUpperCase())).toBe(`u-${PERFIL}@usuarios.kuadra.pascalia.lat`);
  });
  it('hashIp es SHA-256 hexadecimal de ip + pepper', async () => {
    // sha256("1.2.3.4pepper") calculado con openssl
    expect(await hashIp('1.2.3.4', 'pepper')).toBe(
      '712ac23c0601eaca14fcbc55d4b56f2139ec9be0bca908c0176693deb8fb58c3',
    );
    expect(await hashIp('1.2.3.4', 'pepper')).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashIp('1.2.3.5', 'pepper')).not.toBe(await hashIp('1.2.3.4', 'pepper'));
  });
  it('toma la IP del borde primero y luego de x-forwarded-for', () => {
    const h = (o: Record<string, string>) => new Headers(o);
    expect(ipDeCabeceras(h({ 'cf-connecting-ip': '9.9.9.9', 'x-forwarded-for': '1.1.1.1' }))).toBe(
      '9.9.9.9',
    );
    expect(ipDeCabeceras(h({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }))).toBe('1.1.1.1');
    expect(ipDeCabeceras(h({}))).toBe('desconocida');
  });
});

describe('validacion', () => {
  it('normaliza y valida el usuario', () => {
    expect(normalizarUsuario(' JPerez ')).toBe('jperez');
    for (const malo of ['ab', 'a'.repeat(33), 'con espacio', 'ñandu', '', 5, null, undefined]) {
      expect(normalizarUsuario(malo)).toBeNull();
    }
  });
  it('acepta solo usuario y PIN de 6 digitos', () => {
    expect(parsearAcceso({ usuario: 'jperez', pin: '123456' })).toEqual({
      ok: true,
      valor: { usuario: 'jperez', pin: '123456' },
    });
    for (const malo of [
      null,
      [],
      { usuario: 'jperez' },
      { usuario: 'jperez', pin: '12345' },
      { usuario: 'jperez', pin: '1234567' },
      { usuario: 'jperez', pin: 123456 },
      { usuario: 'jperez', pin: '12345a' },
      { usuario: 'jperez', pin: '123456', extra: 1 },
    ]) {
      expect(parsearAcceso(malo).ok).toBe(false);
    }
  });
  it('valida las acciones de kuadra-usuarios', () => {
    const crear = {
      accion: 'crear',
      org_id: ORG,
      usuario: 'Maria',
      nombre: ' Maria Gomez ',
      rol: 'cobrador',
      pin: '123456',
    };
    const r = parsearUsuarios(crear);
    expect(r).toEqual({
      ok: true,
      valor: {
        accion: 'crear',
        org_id: ORG,
        usuario: 'maria',
        nombre: 'Maria Gomez',
        telefono: null,
        rol: 'cobrador',
        pin: '123456',
      },
    });
    expect(parsearUsuarios({ ...crear, telefono: '+57 300 1234567' }).ok).toBe(true);
    expect(parsearUsuarios({ ...crear, telefono: 'abc' }).ok).toBe(false);
    expect(parsearUsuarios({ ...crear, rol: 'dueno' }).ok).toBe(false);
    expect(parsearUsuarios({ ...crear, org_id: 'x' }).ok).toBe(false);
    expect(parsearUsuarios({ ...crear, nombre: 'a' }).ok).toBe(false);
    expect(parsearUsuarios({ ...crear, otro: 1 }).ok).toBe(false);
    expect(parsearUsuarios({ accion: 'borrar' }).ok).toBe(false);
    expect(
      parsearUsuarios({ accion: 'cambiar_pin', org_id: ORG, perfil_id: PERFIL, pin: '654321' }),
    ).toMatchObject({
      ok: true,
      valor: { accion: 'cambiar_pin' },
    });
    expect(
      parsearUsuarios({ accion: 'cambiar_pin', pin_actual: '123456', pin: '654321' }),
    ).toMatchObject({
      ok: true,
      valor: { accion: 'cambiar_pin_propio' },
    });
    expect(parsearUsuarios({ accion: 'cambiar_pin', pin: '654321' }).ok).toBe(false);
    expect(
      parsearUsuarios({
        accion: 'cambiar_pin',
        org_id: ORG,
        perfil_id: PERFIL,
        pin_actual: '123456',
        pin: '654321',
      }).ok,
    ).toBe(false);
    expect(parsearUsuarios({ accion: 'cerrar_sesiones', org_id: ORG, perfil_id: PERFIL }).ok).toBe(
      true,
    );
    expect(parsearUsuarios({ accion: 'cerrar_sesiones', org_id: ORG }).ok).toBe(false);
  });
  it('leerJson rechaza JSON invalido y cuerpos grandes', async () => {
    const pedir = (t: string) => new Request('http://x', { method: 'POST', body: t });
    expect((await leerJson(pedir('{"a":1}'))).ok).toBe(true);
    expect((await leerJson(pedir('{no'))).ok).toBe(false);
    expect((await leerJson(pedir('x'.repeat(5000)))).ok).toBe(false);
  });
});

describe('CORS', () => {
  it('usa los origenes de desarrollo si no hay variable', () => {
    expect(origenesPermitidos(undefined)).toEqual([
      'http://localhost:5173',
      'http://localhost:4173',
    ]);
    expect(origenesPermitidos('  ')).toEqual(['http://localhost:5173', 'http://localhost:4173']);
  });
  it('lee la lista separada por comas, ignora comodines y barras finales', () => {
    expect(origenesPermitidos('https://app.kuadra.co/, https://x.co ,*')).toEqual([
      'https://app.kuadra.co',
      'https://x.co',
    ]);
  });
  it('permite solo origenes de la lista y cualquier cliente sin Origin', () => {
    const lista = ['https://app.kuadra.co'];
    const ok = evaluarCors('https://app.kuadra.co', lista);
    expect(ok.permitido).toBe(true);
    expect(ok.cabeceras['Access-Control-Allow-Origin']).toBe('https://app.kuadra.co');
    expect(ok.cabeceras['Vary']).toBe('Origin');
    const no = evaluarCors('https://malo.example', lista);
    expect(no.permitido).toBe(false);
    expect(no.cabeceras['Access-Control-Allow-Origin']).toBeUndefined();
    expect(evaluarCors(null, lista).permitido).toBe(true);
  });
});
