/** Cambiar el PIN y reconectar: la persona siempre puede abrir y lo no enviado no se pierde. */
import { describe, expect, it, vi } from 'vitest';
import { ErrorApi } from '../datos/api';
import {
  ApiSimulada,
  CONTRASENA_DEMO,
  CORREO_DEMO,
  ID_ORG,
  ID_PERFIL,
  idRuta,
} from '../datos/apiSimulada';
import { registrarCobro } from '../datos/operaciones';
import { dbSinLlave, relojManual } from '../datos/pruebas';
import { reemplazarEstado, Sincronizador } from '../datos/sync';
import { ServicioAcceso } from './acceso';
import {
  abrirBoveda,
  abrirConPrf,
  crearBoveda,
  envolverConPrf,
  ErrorPinIncorrecto,
  reenvolverConPin,
} from './cripto';
import { claseCuenta, motivoPinDebil } from './cuenta';
import { cambiarPin, MENSAJE_PIN_DE_CUENTA, reconectar } from './reconexion';

const tokens = { access_token: 'sim-a-1', refresh_token: 'sim-r-1', expires_at: 1 };
const perfil = { usuario: 'demo', perfil_id: 'p', nombre: 'Demo' };
const NUEVO = '482913';

async function montar(opc: { correo?: boolean } = {}) {
  const reloj = relojManual();
  const db = dbSinLlave();
  const api = new ApiSimulada({ reloj, rol: 'cobrador' });
  const acceso = new ServicioAcceso(db, api, reloj);
  if (opc.correo) {
    await acceso.crearSesionLocal('123456', await api.accesoCorreo(CORREO_DEMO, CONTRASENA_DEMO));
  } else await acceso.iniciarSesion('demo', '123456');
  reloj.avanzar(1000);
  const datos = await api.descargar_ruta(idRuta(1));
  await reemplazarEstado(db, datos);
  await db.guardarMeta('contexto', {
    org_id: ID_ORG,
    org_nombre: 'x',
    ruta_id: idRuta(1),
    ruta_nombre: 'x',
    rol: 'cobrador',
    perfil_id: ID_PERFIL,
  });
  const borrar = vi.fn();
  const sync = new Sincronizador({
    db,
    api,
    reloj,
    enLinea: () => true,
    alSesionInvalida: borrar,
    revocada: () => acceso.sesionRevocada(),
    inicioSesion: () => acceso.inicioSesion(),
  });
  let n = 0;
  const cobrar = async (i: number) => {
    const credito = datos.creditos[i]!;
    await registrarCobro(
      {
        db,
        reloj,
        nuevoId: () => `00000000-0000-7000-8000-${String((n += 1)).padStart(12, '0')}`,
      },
      {
        cliente_id: credito.cliente_id,
        credito_id: credito.id,
        partes: [{ metodo: 'efectivo', monto: 1000 }],
      },
    );
  };
  const pendientes = () => db.outbox.where('estado').equals('pendiente').toArray();
  const abre = async (pin: string) => {
    acceso.bloquear();
    await acceso.desbloquear(pin);
  };
  return { reloj, db, api, acceso, sync, borrar, cobrar, pendientes, abre };
}

/** El «servidor» recibe la petición, pero la respuesta no vuelve. */
function perderRespuesta(api: ApiSimulada, { aplica }: { aplica: boolean }) {
  const real = api.admin.usuarios.bind(api.admin);
  vi.spyOn(api.admin, 'usuarios').mockImplementationOnce(async (a) => {
    if (aplica) await real(a);
    throw new ErrorApi(0, 'Sin conexión');
  });
}

describe('reglas del PIN', () => {
  it('rechaza el actual, los dígitos iguales y los números seguidos', () => {
    for (const malo of ['482913', '000000', '999999', '123456', '654321', '012345', '987654']) {
      expect(motivoPinDebil(malo, '482913'), malo).not.toBeNull();
    }
    for (const bueno of ['482914', '112233', '135790', '123457']) {
      expect(motivoPinDebil(bueno, '482913'), bueno).toBeNull();
    }
  });

  it('la clase de cuenta sale del claim email; si no se puede leer, es de usuario', () => {
    const t = (email: string) => `h.${btoa(JSON.stringify({ email })).replace(/=+$/, '')}.f`;
    expect(claseCuenta(t('u-abc@usuarios.kuadra.pascalia.lat'))).toBe('usuario');
    expect(claseCuenta(t('duena@negocio.co'))).toBe('correo');
    for (const x of [undefined, '', 'sim-a-1', 'a.%%%.c', `h.${btoa('{}')}.f`]) {
      expect(claseCuenta(x)).toBe('usuario');
    }
  });
});

describe('reenvolverConPin', () => {
  it('cambia el PIN conservando llave, sal, tokens, datos y huella', async () => {
    const b = await crearBoveda('123456', tokens, perfil, 'x');
    const llave = [...b.llaveLocal];
    const prf = crypto.getRandomValues(new Uint8Array(32));
    const conHuella = await envolverConPrf(b.registro, '123456', prf, {
      id_credencial: 'c',
      sal_prf: 's',
    });
    const n = await reenvolverConPin({ ...conHuella, intentos_fallidos: 3 }, '123456', NUEVO);
    expect(n).toMatchObject({
      sal: conHuella.sal,
      datos: conHuella.datos,
      bio: conHuella.bio,
      inicio: 'x',
      intentos_fallidos: 0,
    });
    expect(n.iv_dek).not.toBe(conHuella.iv_dek);
    const abierta = await abrirBoveda(n, NUEVO);
    expect([...abierta.llaveLocal]).toEqual(llave);
    expect(abierta.tokens).toEqual(tokens);
    expect([...(await abrirConPrf(n, prf)).llaveLocal]).toEqual(llave);
    await expect(abrirBoveda(n, '123456')).rejects.toBeInstanceOf(ErrorPinIncorrecto);
  });

  it('con el PIN actual equivocado no cambia nada', async () => {
    const b = await crearBoveda('123456', tokens, perfil, 'x');
    await expect(reenvolverConPin(b.registro, '000000', NUEVO)).rejects.toBeInstanceOf(
      ErrorPinIncorrecto,
    );
  });

  it('la base local sigue legible y otra pestaña no devuelve el PIN viejo', async () => {
    const m = await montar();
    await m.cobrar(0);
    const otra = new ServicioAcceso(m.db, m.api, m.reloj);
    await otra.desbloquear('123456');
    await m.acceso.cambiarPinLocal('123456', NUEVO);
    // La otra pestaña, con su registro viejo, renueva tokens.
    await otra.guardarTokens({ access_token: 'sim-a-77', refresh_token: 'sim-r-77' });
    await expect(m.abre('123456')).rejects.toThrow('PIN incorrecto');
    await m.abre(NUEVO);
    expect((await abrirBoveda((await m.acceso.registro())!, NUEVO)).tokens.refresh_token).toBe(
      'sim-r-77',
    );
    expect(await m.pendientes()).toHaveLength(1);
    expect(await m.db.clientes.count()).toBeGreaterThan(0);
  });

  it('«Tu PIN actual»: al tercer error pide bloquear y no toca el contador del desbloqueo', async () => {
    const m = await montar();
    expect(await m.acceso.comprobarPinActual('000000')).toBe('mal');
    expect(await m.acceso.comprobarPinActual('000000')).toBe('mal');
    expect(await m.acceso.comprobarPinActual('000000')).toBe('bloquear');
    expect((await m.acceso.registro())!.intentos_fallidos).toBe(0);
  });
});

describe('cambiar mi PIN', () => {
  const datos = { actual: '123456', nuevo: NUEVO };

  it('cambia el servidor, el teléfono y la sesión', async () => {
    const m = await montar();
    expect(await cambiarPin(m, datos)).toEqual({ tipo: 'ok', conectado: true, aviso: undefined });
    await expect(m.abre('123456')).rejects.toThrow('PIN incorrecto');
    await m.abre(NUEVO);
    expect(m.acceso.sesionAceptada).toBe(true);
    await expect(m.api.acceso('demo', NUEVO)).resolves.toBeDefined();
  });

  it.each([423, 429, 503, 402, 403])(
    'el servidor responde %i: todo queda igual',
    async (estado) => {
      const m = await montar();
      vi.spyOn(m.api.admin, 'usuarios').mockRejectedValueOnce(new ErrorApi(estado, 'no'));
      const entrar = vi.spyOn(m.api, 'acceso');
      expect((await cambiarPin(m, datos)).tipo).toBe('error');
      expect(entrar).not.toHaveBeenCalled();
      await m.abre('123456');
    },
  );

  it('respuesta perdida pero aplicado: el PIN nuevo entra y sigue como éxito', async () => {
    const m = await montar();
    perderRespuesta(m.api, { aplica: true });
    expect(await cambiarPin(m, datos)).toMatchObject({ tipo: 'ok', conectado: true });
    await m.abre(NUEVO);
    expect(m.acceso.sesionAceptada).toBe(true);
  });

  it('respuesta perdida y no aplicado: queda el PIN anterior', async () => {
    const m = await montar();
    perderRespuesta(m.api, { aplica: false });
    expect(await cambiarPin(m, datos)).toEqual({
      tipo: 'error',
      mensaje: 'No se cambió el PIN. Inténtalo de nuevo.',
    });
    await m.abre('123456');
  });

  it('respuesta perdida y sin red: queda el PIN local y explica qué hacer', async () => {
    const m = await montar();
    vi.spyOn(m.api.admin, 'usuarios').mockImplementationOnce(async () => {
      m.api.sinRed = true;
      throw new ErrorApi(0, 'Sin conexión');
    });
    const r = await cambiarPin(m, datos);
    expect(r).toMatchObject({ tipo: 'error' });
    expect(r).toHaveProperty('mensaje', expect.stringContaining('No sabemos'));
    await m.abre('123456');
  });

  it('cambió, pero el acceso falla por red: PIN nuevo y queda por reconectar', async () => {
    const m = await montar();
    vi.spyOn(m.api, 'acceso').mockRejectedValueOnce(new ErrorApi(0, 'Sin conexión'));
    expect(await cambiarPin(m, datos)).toMatchObject({ tipo: 'ok', conectado: false });
    await m.abre(NUEVO);
    expect(m.acceso.sesionRechazada).toBe(true);
    expect(await reconectar(m, { tipo: 'usuario', pin: NUEVO })).toEqual({
      tipo: 'ok',
      pinDistinto: false,
    });
  });

  it('si no se puede guardar el PIN nuevo en el teléfono, abre con el anterior y lo dice', async () => {
    const m = await montar();
    vi.spyOn(m.acceso, 'cambiarPinLocal').mockRejectedValueOnce(new Error('disco lleno'));
    const r = await cambiarPin(m, datos);
    expect(r).toHaveProperty('aviso', expect.stringContaining('sigue abriendo con el anterior'));
    await m.abre('123456');
  });

  it('si el PIN de la cuenta es otro, lo pide y unifica', async () => {
    const m = await montar();
    m.api.administradorCambiaPin('770011');
    await reconectar(m, { tipo: 'usuario', pin: '770011' });
    expect(await cambiarPin(m, datos)).toEqual({
      tipo: 'pin_cuenta',
      mensaje: MENSAJE_PIN_DE_CUENTA,
    });
    await m.abre('123456');
    expect(await cambiarPin(m, { ...datos, pinCuenta: '770011' })).toMatchObject({ tipo: 'ok' });
    await m.abre(NUEVO);
    await expect(m.api.acceso('demo', NUEVO)).resolves.toBeDefined();
  });

  it('con la sesión muerta no cambia nada y pide reconectar', async () => {
    const m = await montar();
    m.api.administradorCambiaPin('770011');
    expect(await cambiarPin(m, datos)).toEqual({ tipo: 'sesion' });
    await m.abre('123456');
  });

  it('cuenta de correo: solo el teléfono, sin señal y sin llamar al servidor', async () => {
    const m = await montar({ correo: true });
    expect(m.acceso.claseCuenta()).toBe('correo');
    const usuarios = vi.spyOn(m.api.admin, 'usuarios');
    const entrar = vi.spyOn(m.api, 'acceso');
    m.api.sinRed = true;
    expect(await cambiarPin(m, datos)).toEqual({ tipo: 'ok', conectado: true });
    expect(usuarios).not.toHaveBeenCalled();
    expect(entrar).not.toHaveBeenCalled();
    await m.abre(NUEVO);
  });
});

describe('sesión muerta', () => {
  it('EL CASO CLAVE: el admin cambia el PIN, no se borra nada y los 2 cobros llegan una vez', async () => {
    const m = await montar();
    await m.cobrar(0);
    await m.cobrar(1);
    const inicio = await m.acceso.inicioSesion();
    m.api.administradorCambiaPin(NUEVO);

    const r = await m.sync.sincronizar({ forzar: true });
    expect(r).toMatchObject({ reconectar: true, sesionInvalida: false, subidos: 0 });
    expect(m.borrar).not.toHaveBeenCalled();
    const cola = await m.pendientes();
    expect(cola).toHaveLength(2);
    expect(cola.every((i) => i.intentos === 0)).toBe(true);

    // Sigue cobrando y abriendo con el PIN de siempre; no reintenta la cola.
    await m.abre('123456');
    const insertar = vi.spyOn(m.api, 'insertar');
    await m.sync.sincronizar({ forzar: true });
    expect(insertar).not.toHaveBeenCalled();

    expect(await reconectar(m, { tipo: 'usuario', pin: '123456' })).toMatchObject({
      tipo: 'error',
    });
    expect(await reconectar(m, { tipo: 'usuario', pin: NUEVO })).toEqual({
      tipo: 'ok',
      pinDistinto: true,
    });
    m.sync.conectado();
    await m.sync.sincronizar({ forzar: true, descargar: true });

    expect(m.api.recibidos.pagos).toHaveLength(2);
    for (const p of m.api.recibidos.pagos) expect(m.api.veces('pagos', String(p.id))).toBe(1);
    expect(await m.pendientes()).toHaveLength(0);
    expect(await m.acceso.inicioSesion()).toBe(inicio);
    await m.abre('123456');
    expect(m.acceso.sesionAceptada).toBe(true);
  });

  it('celular perdido: se borra aunque la sesión ya esté muerta', async () => {
    const m = await montar();
    await m.cobrar(0);
    m.api.administradorCambiaPin(NUEVO);
    await m.sync.sincronizar({ forzar: true });
    expect(m.borrar).not.toHaveBeenCalled();
    m.api.revocarSesion();
    expect((await m.sync.sincronizar({ forzar: true })).sesionInvalida).toBe(true);
    expect(m.borrar).toHaveBeenCalledOnce();
  });

  it('revocada: al reconectar también se avisa para borrar y no se guardan tokens', async () => {
    const m = await montar();
    m.api.revocarSesion();
    const antes = (await m.acceso.registro())!.datos;
    expect(await reconectar(m, { tipo: 'usuario', pin: '123456' })).toEqual({ tipo: 'revocada' });
    expect((await m.acceso.registro())!.datos).toBe(antes);
  });

  it('sin red: ni borra ni pide reconectar', async () => {
    const m = await montar();
    await m.cobrar(0);
    m.api.administradorCambiaPin(NUEVO);
    m.api.sinRed = true;
    const r = await m.sync.sincronizar({ forzar: true });
    expect(r).toMatchObject({ reconectar: false, sesionInvalida: false });
    expect(m.sync.reconectar).toBe(false);
    expect(await m.pendientes()).toHaveLength(1);
    await m.abre('123456');
    expect(m.acceso.sesionRechazada).toBe(false);
  });

  it.each([
    ['sin respuesta', 0],
    ['servidor caído', 500],
    ['función sin desplegar', 404],
  ])('si no se sabe si la revocaron (%s), se conserva todo', async (_n, estado) => {
    const m = await montar();
    await m.cobrar(0);
    m.api.revocarSesion();
    vi.spyOn(m.api, 'sesionRevocada').mockRejectedValue(new ErrorApi(estado, 'x'));
    expect((await m.sync.sincronizar({ forzar: true })).reconectar).toBe(true);
    expect(m.borrar).not.toHaveBeenCalled();
    expect(await m.pendientes()).toHaveLength(1);
  });

  it.each([429, 503])('el refresco responde %i: no es una sesión muerta', async (estado) => {
    const m = await montar();
    await m.cobrar(0);
    m.api.administradorCambiaPin(NUEVO);
    vi.spyOn(m.api, 'refrescarSesion').mockRejectedValue(new ErrorApi(estado, 'x'));
    const r = await m.sync.sincronizar({ forzar: true });
    expect(r).toMatchObject({ reconectar: false, sesionInvalida: false, reintentos: 1 });
    expect(m.borrar).not.toHaveBeenCalled();
  });

  it('las fotos no gastan intentos ni se rechazan con la sesión muerta', async () => {
    const m = await montar();
    await m.db.fotos.put({
      path: `${ID_ORG}/gastos/f.webp`,
      clave: 'gastos:f',
      datos: new Uint8Array([1]),
      tipo: 'image/webp',
      estado: 'pendiente',
      intentos: 4,
      proximo_intento: 0,
    });
    m.api.administradorCambiaPin(NUEVO);
    vi.spyOn(m.api, 'subirArchivo').mockRejectedValue(new ErrorApi(403, 'RLS'));
    expect((await m.sync.sincronizar({ forzar: true })).reconectar).toBe(true);
    expect(await m.db.fotos.toArray()).toMatchObject([{ estado: 'pendiente', intentos: 4 }]);
  });

  it('perfil distinto al reconectar: se rechaza sin tocar datos', async () => {
    const m = await montar();
    await m.cobrar(0);
    m.api.administradorCambiaPin(NUEVO);
    const antes = await m.acceso.registro();
    const real = m.api.acceso.bind(m.api);
    vi.spyOn(m.api, 'acceso').mockImplementationOnce(async (u, p) => {
      const r = await real(u, p);
      return { ...r, perfil: { ...r.perfil, id: 'otra-persona' } };
    });
    const cerrar = vi.spyOn(m.api, 'cerrarSesion');
    const r = await reconectar(m, { tipo: 'usuario', pin: NUEVO });
    expect(r).toHaveProperty('mensaje', expect.stringContaining('otra persona'));
    expect(cerrar).toHaveBeenCalled();
    expect(await m.acceso.registro()).toEqual(antes);
    expect(await m.pendientes()).toHaveLength(1);
  });

  it('cuenta de correo: reconecta con correo y contraseña', async () => {
    const m = await montar({ correo: true });
    m.api.administradorCambiaPin(NUEVO);
    expect(
      await reconectar(m, { tipo: 'correo', correo: CORREO_DEMO, contrasena: CONTRASENA_DEMO }),
    ).toEqual({ tipo: 'ok', pinDistinto: false });
  });
});
