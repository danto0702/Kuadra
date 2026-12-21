import { describe, expect, it } from 'vitest';
import { ApiSimulada } from '../datos/apiSimulada';
import { dbNueva } from '../datos/pruebas';
import {
  ITERACIONES_PBKDF2,
  abrirBoveda,
  actualizarTokens,
  crearBoveda,
  ErrorPinIncorrecto,
} from './cripto';
import {
  ErrorDatosBorrados,
  ErrorPinConIntentos,
  MAX_INTENTOS_PIN,
  ServicioAcceso,
} from './acceso';

const tokens = { access_token: 'sim-a-1', refresh_token: 'sim-r-1', expires_at: 1 };
const perfil = { usuario: 'demo', perfil_id: 'p', nombre: 'Demo' };

describe('cifrado de la sesión', () => {
  it('usa PBKDF2 con al menos 310.000 iteraciones y sal aleatoria', async () => {
    expect(ITERACIONES_PBKDF2).toBeGreaterThanOrEqual(310_000);
    const a = await crearBoveda('123456', tokens, perfil, 'x');
    const b = await crearBoveda('123456', tokens, perfil, 'x');
    expect(a.registro.iteraciones).toBeGreaterThanOrEqual(310_000);
    expect(a.registro.sal).not.toBe(b.registro.sal);
  });

  it('descifra con el PIN correcto y no deja los tokens en claro', async () => {
    const { registro } = await crearBoveda('123456', tokens, perfil, 'x');
    expect(JSON.stringify(registro)).not.toContain('sim-r-1');
    const abierta = await abrirBoveda(registro, '123456');
    expect(abierta.tokens).toEqual(tokens);
  });

  it('un PIN incorrecto falla la autenticación de AES-GCM', async () => {
    const { registro } = await crearBoveda('123456', tokens, perfil, 'x');
    await expect(abrirBoveda(registro, '654321')).rejects.toBeInstanceOf(ErrorPinIncorrecto);
  });

  it('renovar los tokens conserva la llave y se descifran con el mismo PIN', async () => {
    const b = await crearBoveda('123456', tokens, perfil, 'x');
    const nuevo = await actualizarTokens(b.registro, b.dek, { ...tokens, access_token: 'sim-a-2' });
    expect((await abrirBoveda(nuevo, '123456')).tokens.access_token).toBe('sim-a-2');
  });
});

describe('servicio de acceso', () => {
  it('entra con red, desbloquea sin red con el PIN y cuenta los fallos', async () => {
    const db = dbNueva();
    const api = new ApiSimulada();
    const s = new ServicioAcceso(db, api);
    await s.iniciarSesion('demo', '123456', { terminos_en: 'x', mayor_de_18: true, version: 'v' });
    expect((await db.leerMeta<{ mayor_de_18: boolean }>('aceptacion'))?.mayor_de_18).toBe(true);
    s.bloquear();
    expect(s.desbloqueada).toBe(false);
    await s.desbloquear('123456');
    expect(s.desbloqueada).toBe(true);
    s.bloquear();
    await expect(s.desbloquear('000000')).rejects.toBeInstanceOf(ErrorPinConIntentos);
    expect((await s.registro())?.intentos_fallidos).toBe(1);
    await s.desbloquear('123456');
    expect((await s.registro())?.intentos_fallidos).toBe(0);
  });

  it('al 5.º PIN fallido borra todos los datos locales', async () => {
    const db = dbNueva();
    const s = new ServicioAcceso(db, new ApiSimulada());
    await s.iniciarSesion('demo', '123456');
    await db.guardarMeta('contexto', { x: 1 });
    s.bloquear();
    for (let i = 1; i < MAX_INTENTOS_PIN; i += 1) {
      await expect(s.desbloquear('111111')).rejects.toBeInstanceOf(ErrorPinConIntentos);
    }
    await expect(s.desbloquear('111111')).rejects.toBeInstanceOf(ErrorDatosBorrados);
    expect(await db.sesion.count()).toBe(0);
    expect(await db.meta.count()).toBe(0);
  });

  it('guarda cifrados los tokens renovados, incluso si ocurrieron con la app bloqueada', async () => {
    const db = dbNueva();
    const api = new ApiSimulada();
    const s = new ServicioAcceso(db, api);
    await s.iniciarSesion('demo', '123456');
    s.bloquear();
    await api.refrescarSesion();
    await s.guardarTokens({ access_token: 'sim-a-9', refresh_token: 'sim-r-9' });
    await s.desbloquear('123456');
    const abierta = await abrirBoveda((await s.registro())!, '123456');
    expect(abierta.tokens.refresh_token).toBe('sim-r-9');
  });

  it('un acceso con credenciales malas no guarda nada', async () => {
    const db = dbNueva();
    const s = new ServicioAcceso(db, new ApiSimulada());
    await expect(s.iniciarSesion('demo', '000000')).rejects.toMatchObject({ estado: 401 });
    expect(await db.sesion.count()).toBe(0);
  });
});
