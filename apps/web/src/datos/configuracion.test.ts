import { describe, expect, it } from 'vitest';
import { ApiSimulada, ID_ORG, ID_PERFIL, idRuta } from './apiSimulada';
import type { OpcionesSimulada } from './apiSimulada';
import { ErrorApi } from './api';
import type { Persona } from './admin';
import { solicitudCredito } from './creditos';
import { formEmpresa, fusionarEmpresa } from './empresa';
import { mensajeServidor } from './errores';
import { impideCambio } from './personas';
import { condicionesDe, FORM_INICIAL, leerPorcentaje, planDe, porcentajeTxt } from './plantillas';

const persona = (p: Partial<Persona> & { perfil_id: string }): Persona => ({
  usuario: p.perfil_id,
  nombre: p.perfil_id,
  telefono: null,
  rol: 'admin',
  activo: true,
  tope_gasto_diario: null,
  tope_credito: null,
  ...p,
});

async function api(opciones: OpcionesSimulada = {}) {
  const a = new ApiSimulada({ clientes: 4, panelCajas: false, ...opciones });
  await a.acceso('demo', '123456');
  return a;
}

const condiciones = condicionesDe({ ...FORM_INICIAL, cuotas: '10', tasa: '20' }).condiciones!;

async function solicitud(
  a: ApiSimulada,
  extra: Partial<Parameters<typeof solicitudCredito>[0]> = {},
) {
  const d = await a.descargar_ruta(idRuta(1));
  return solicitudCredito({
    id: 'nuevo-1',
    orgId: ID_ORG,
    clienteId: d.clientes[0]!.id,
    rutaId: idRuta(1),
    plantillaId: null,
    condiciones,
    capital: 100_000,
    fechaInicio: '2026-12-21',
    plan: planDe(condiciones, extra.capital ?? 100_000, '2026-12-21').plan!,
    metodo: 'efectivo',
    sesionCajaId: d.sesion_abierta!.id,
    ...extra,
  });
}

describe('tasas y condiciones', () => {
  it('lee porcentajes como puntos básicos enteros', () => {
    expect(leerPorcentaje('20')).toBe(2000);
    expect(leerPorcentaje('2,5')).toBe(250);
    expect(leerPorcentaje('0.05')).toBe(5);
    expect(leerPorcentaje('2,555')).toBeNull();
    expect(leerPorcentaje('-1')).toBeNull();
    expect([2000, 250, 5].map(porcentajeTxt)).toEqual(['20', '2,5', '0,05']);
  });

  it('exige cuotas, tasa y los días cuando la frecuencia es cada k', () => {
    const r = condicionesDe({ ...FORM_INICIAL, frecuencia: 'cada_k_dias', mora: true });
    expect(r.condiciones).toBeNull();
    expect(Object.keys(r.errores).sort()).toEqual(['cadaK', 'cuotas', 'moraTasa', 'tasa']);
  });
});

describe('reglas de la empresa', () => {
  it('guarda solo lo cambiado y conserva las claves ajenas', () => {
    const antes = formEmpresa('Negocio', { qr_url: '/qr', tope_gasto_diario: 5000 });
    const fresca = {
      nombre: 'Negocio renombrado por otro',
      config: { qr_url: '/qr-nuevo', tope_gasto_diario: 5000, arqueo_ciego: true },
    };
    const r = fusionarEmpresa(antes, { ...antes, topeGasto: '', cobradorCrea: true }, fresca);
    expect(r.nombre).toBe('Negocio renombrado por otro');
    expect(r.config).toEqual({
      qr_url: '/qr-nuevo',
      arqueo_ciego: true,
      cobrador_crea_creditos: true,
    });
  });
});

describe('acceso de administradores', () => {
  const yo = persona({ perfil_id: 'yo' });

  it('no deja la empresa sin administrador ni quitarse el propio acceso', () => {
    expect(impideCambio(yo, { activo: false }, [yo], 'yo')).toMatch('sin un administrador');
    const otro = persona({ perfil_id: 'otro' });
    expect(impideCambio(yo, { rol: 'cobrador' }, [yo, otro], 'yo')).toMatch('tu propio acceso');
    expect(impideCambio(otro, { activo: false }, [yo, otro], 'yo')).toBeNull();
    expect(impideCambio(yo, { rol: 'admin' }, [yo], 'yo')).toBeNull();
  });
});

describe('servidor simulado: créditos', () => {
  it('es idempotente por id y rechaza el mismo id con otros datos', async () => {
    const a = await api();
    const p = await solicitud(a);
    await a.rpc('crear_credito', { p });
    await a.rpc('crear_credito', { p });
    expect((await a.descargar_ruta(idRuta(1))).creditos.filter((c) => c.id === 'nuevo-1')).toEqual([
      expect.objectContaining({ saldo: 120_000 }),
    ]);
    const salidas = a.caja.movimientos.filter((m) => m.tipo === 'desembolso_credito');
    expect(salidas.map((m) => m.monto)).toEqual([100_000]);
    const otro = await solicitud(a, { capital: 200_000 });
    await expect(a.rpc('crear_credito', { p: otro })).rejects.toMatchObject({ codigo: '23505' });
  });

  it('renueva: compensa el saldo y entrega solo la diferencia', async () => {
    const a = await api();
    const antes = await a.descargar_ruta(idRuta(1));
    const viejo = antes.creditos[0]!;
    const p = await solicitud(a, {
      clienteId: viejo.cliente_id,
      capital: 200_000,
      refinanciadoDesdeId: viejo.id,
    });
    await a.rpc('renovar_credito', { p });
    const d = await a.descargar_ruta(idRuta(1));
    expect(d.creditos.some((c) => c.id === viejo.id)).toBe(false);
    const salida = a.caja.movimientos.find((m) => m.tipo === 'desembolso_credito')!;
    expect(salida.monto).toBe(200_000 - viejo.saldo!);
    expect(d.pagos_oficina?.some((x) => x.credito_id === viejo.id)).toBe(false);
  });

  it('el cobrador solo crea si la regla lo permite, y el bloqueado es solo del admin', async () => {
    const sinRegla = await api({ rol: 'cobrador' });
    const error = await sinRegla
      .rpc('crear_credito', { p: await solicitud(sinRegla) })
      .catch((e: unknown) => e);
    expect(mensajeServidor(error, 'x')).toMatch('no deja que el cobrador');

    const conRegla = await api({ rol: 'cobrador', config: { cobrador_crea_creditos: true } });
    await expect(conRegla.rpc('crear_credito', { p: await solicitud(conRegla) })).resolves.toBe(
      'nuevo-1',
    );

    const sup = await api({ rol: 'supervisor' });
    const d = await sup.descargar_ruta(idRuta(1));
    await sup.admin.actualizarCliente(d.clientes[0]!.id, {
      bloqueado: true,
      motivo_bloqueo: 'No paga',
    });
    await expect(sup.rpc('crear_credito', { p: await solicitud(sup) })).rejects.toThrow(
      'Cliente bloqueado',
    );
  });
});

describe('servidor simulado: configuración', () => {
  it('empresa vacía: sin rutas, y al crear una se puede descargar y abrir caja', async () => {
    const a = await api({ vacia: true });
    expect((await a.mis_contextos())[0]!.rutas).toEqual([]);
    expect(await a.admin.estadoInicio()).toEqual({
      ruta: false,
      cobrador: false,
      plantilla: false,
      cliente: false,
      credito: false,
      caja: false,
    });
    await a.admin.crearRuta({ id: 'r1', org_id: ID_ORG, nombre: 'Norte', cobrador_id: ID_PERFIL });
    await a.rpc('abrir_cajas_del_dia', { p_bases: [{ ruta_id: 'r1', base: 0 }] });
    const d = await a.descargar_ruta('r1');
    expect(d.sesion_abierta?.estado).toBe('abierta');
    expect(d.clientes).toEqual([]);
  });

  it('solo el admin configura; el PIN no queda guardado', async () => {
    const sup = await api({ rol: 'supervisor' });
    await expect(
      sup.admin.crearRuta({ id: 'r9', org_id: ID_ORG, nombre: 'X', cobrador_id: null }),
    ).rejects.toMatchObject({ codigo: '42501' });

    const a = await api();
    const alta = {
      accion: 'crear' as const,
      org_id: ID_ORG,
      usuario: 'nuevo.cobrador',
      nombre: 'Nuevo Cobrador',
      rol: 'cobrador' as const,
      pin: '748213',
    };
    await a.admin.usuarios(alta);
    await expect(a.admin.usuarios(alta)).rejects.toMatchObject({ codigo: 'ya_miembro' });
    await expect(a.admin.usuarios({ ...alta, usuario: 'otro', pin: '12' })).rejects.toBeInstanceOf(
      ErrorApi,
    );
    expect(JSON.stringify([await a.admin.leer(), a.admin.accionesUsuarios])).not.toContain(
      '748213',
    );
  });

  it('la plantilla no repite nombre y el cliente bloqueado exige motivo', async () => {
    const a = await api();
    const [p] = (await a.admin.leer()).plantillas;
    await expect(a.admin.crearPlantilla({ ...p!, id: 'otra' })).rejects.toMatchObject({
      codigo: '23505',
    });
    const c = (await a.descargar_ruta(idRuta(1))).clientes[0]!;
    await expect(a.admin.actualizarCliente(c.id, { bloqueado: true })).rejects.toThrow('motivo');
  });
});
