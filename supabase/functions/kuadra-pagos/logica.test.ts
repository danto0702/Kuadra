import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  configurarWompi,
  firmaIntegridad,
  manejarPagos,
  type ConfigWompi,
  type DepsPagos,
} from './logica.ts';

const UID = '11000000-0000-4000-8000-000000000001';
const ORG = '22000000-0000-4000-8000-000000000001';
const REF = 'KUA-0123456789abcdef0123456789abcdef';
const INTEGRIDAD = 'test_integrity_SECRETOINTEGRIDAD';
const EVENTOS = 'test_events_SECRETOEVENTOS';
const WOMPI = configurarWompi('pub_test_publica', INTEGRIDAD, EVENTOS) as ConfigWompi;
const ORIGEN = 'https://kuadra.example';

const TX = {
  id: '1234-1610641025-49201',
  reference: REF,
  status: 'APPROVED',
  amount_in_cents: 17900000,
  currency: 'COP',
  payment_method_type: 'CARD',
};

async function sha(t: string): Promise<string> {
  const r = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
  return Array.from(new Uint8Array(r), (b) => b.toString(16).padStart(2, '0')).join('');
}

afterEach(() => vi.restoreAllMocks());

function falsas(cambios: Partial<DepsPagos> = {}) {
  const deps = {
    origenes: [ORIGEN],
    wompi: WOMPI as ConfigWompi | null,
    usuarioDeJwt: vi.fn(async (jwt: string) => (jwt === 'bueno' ? { id: UID } : null)),
    crear: vi.fn<DepsPagos['crear']>(async () => ({
      ok: true,
      valor: { referencia: REF, monto: 179000, vence: '2027-01-01T13:00:00.5+00:00' },
    })),
    estado: vi.fn<DepsPagos['estado']>(async () => ({
      ok: true,
      valor: { estado: 'creado', monto: 179000 },
    })),
    confirmar: vi.fn<DepsPagos['confirmar']>(async () => ({
      ok: true,
      valor: { estado: 'aprobado', motivo: null, org_id: ORG },
    })),
    obtener: vi.fn<DepsPagos['obtener']>(async () => ({ estado: 200, cuerpo: { data: TX } })),
  } satisfies DepsPagos;
  return Object.assign(deps, cambios) as typeof deps;
}

async function llamar(
  deps: DepsPagos,
  cuerpo: unknown,
  cabeceras: Record<string, string> = { origin: ORIGEN, authorization: 'Bearer bueno' },
  ruta = '',
  metodo = 'POST',
) {
  const res = await manejarPagos(
    new Request(`https://x/kuadra-pagos${ruta}`, {
      method: metodo,
      headers: cabeceras,
      body: metodo === 'POST' ? JSON.stringify(cuerpo) : null,
    }),
    deps,
  );
  const texto = await res.text();
  return { res, estado: res.status, texto, cuerpo: texto ? JSON.parse(texto) : null };
}

const CREAR = {
  accion: 'crear',
  org_id: ORG,
  plan: 'negocio',
  ciclo: 'mensual',
  rutas_adicionales: 0,
};
const VERIFICAR = { accion: 'verificar', org_id: ORG, referencia: REF, id: TX.id };

/** Aviso firmado a mano: valores de las propiedades + timestamp + secreto. */
async function aviso(
  propiedades = ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
  transaccion: Record<string, unknown> = TX,
  secreto = EVENTOS,
) {
  const marca = 1530291411;
  const valores = propiedades.map((p) => String(transaccion[p.split('.')[1] ?? ''])).join('');
  return {
    event: 'transaction.updated',
    data: { transaction: transaccion },
    environment: 'test',
    signature: { properties: propiedades, checksum: await sha(`${valores}${marca}${secreto}`) },
    timestamp: marca,
  };
}

const enviar = async (deps: DepsPagos, cuerpo: unknown) =>
  llamar(deps, await cuerpo, {}, '/eventos');

describe('configuracion', () => {
  it('solo con las tres llaves del mismo ambiente', () => {
    expect(configurarWompi('pub_prod_a', 'prod_integrity_b', 'prod_events_c')).toMatchObject({
      pruebas: false,
      api: 'https://production.wompi.co/v1',
    });
    expect(WOMPI).toMatchObject({ pruebas: true, api: 'https://sandbox.wompi.co/v1' });
    expect(configurarWompi('pub_prod_a', INTEGRIDAD, EVENTOS)).toBeNull();
    expect(configurarWompi('pub_test_a', INTEGRIDAD, 'prod_events_c')).toBeNull();
    expect(configurarWompi('pub_test_a', '', EVENTOS)).toBeNull();
    expect(configurarWompi('', '', '')).toBeNull();
  });

  it('disponible, y sin llaves no se puede crear ni verificar', async () => {
    expect((await llamar(falsas(), { accion: 'disponible' })).cuerpo).toEqual({
      disponible: true,
      pruebas: true,
    });
    const deps = falsas({ wompi: null });
    expect((await llamar(deps, { accion: 'disponible' })).cuerpo).toEqual({
      disponible: false,
      pruebas: false,
    });
    expect((await llamar(deps, CREAR)).estado).toBe(409);
    expect((await llamar(deps, VERIFICAR)).estado).toBe(409);
    expect((await enviar(deps, aviso())).estado).toBe(503);
    expect(deps.crear).not.toHaveBeenCalled();
    expect(deps.confirmar).not.toHaveBeenCalled();
  });

  it('CORS por lista, metodo y accion desconocida', async () => {
    const deps = falsas();
    expect(
      (await llamar(deps, { accion: 'disponible' }, { origin: 'https://mal.example' })).estado,
    ).toBe(403);
    expect((await llamar(deps, null, { origin: ORIGEN }, '', 'GET')).estado).toBe(405);
    expect((await llamar(deps, { accion: 'otra' })).estado).toBe(400);
    expect((await llamar(deps, [1])).estado).toBe(400);
  });
});

describe('crear', () => {
  it('firma de integridad: vector calculado a mano', async () => {
    // printf '%s' 'KUA-abc17900000COP2027-01-01T13:00:00.000Ztest_integrity_x' | sha256sum
    expect(
      await firmaIntegridad('KUA-abc', 17900000, '2027-01-01T13:00:00.000Z', 'test_integrity_x'),
    ).toBe('e937fa5124c8034ee12be9080e8f4950721a9473a05ed4800669a06b37354bb8');
  });

  it('arma la URL del checkout sin secretos ni datos personales', async () => {
    const deps = falsas();
    const r = await llamar(deps, CREAR);
    expect(r.estado).toBe(200);
    expect(deps.crear).toHaveBeenCalledWith(ORG, 'negocio', 'mensual', 0, UID, true);
    expect(r.cuerpo).toMatchObject({ referencia: REF, monto: 179000 });
    const u = new URL(r.cuerpo.url);
    expect(u.origin + u.pathname).toBe('https://checkout.wompi.co/p/');
    const q: Record<string, string> = {};
    u.searchParams.forEach((v, k) => (q[k] = v));
    expect(q).toEqual({
      'public-key': 'pub_test_publica',
      currency: 'COP',
      'amount-in-cents': '17900000',
      reference: REF,
      'expiration-time': '2027-01-01T13:00:00.500Z',
      'redirect-url': `${ORIGEN}/plan?pago=${REF}`,
      'signature:integrity': await sha(`${REF}17900000COP2027-01-01T13:00:00.500Z${INTEGRIDAD}`),
    });
    expect(r.texto).not.toContain('SECRETO');
  });

  it('sesion, datos y origen', async () => {
    const deps = falsas();
    expect((await llamar(deps, CREAR, { origin: ORIGEN })).estado).toBe(401);
    expect(
      (await llamar(deps, CREAR, { origin: ORIGEN, authorization: 'Bearer malo' })).estado,
    ).toBe(401);
    expect((await llamar(deps, CREAR, { authorization: 'Bearer bueno' })).estado).toBe(403);
    for (const malo of [
      { org_id: 'x' },
      { plan: 'A B' },
      { ciclo: 'semanal' },
      { rutas_adicionales: 1.5 },
      { rutas_adicionales: -1 },
      { monto: 1 },
    ])
      expect((await llamar(deps, { ...CREAR, ...malo })).estado).toBe(400);
    expect(deps.crear).not.toHaveBeenCalled();
  });

  it.each([
    ['42501', 403],
    ['22023', 400],
    ['55000', 409],
    ['KU403', 409],
    ['54000', 429],
    ['XX000', 500],
  ])('error %s de la base: %i', async (codigo, estado) => {
    const deps = falsas({
      crear: vi.fn(async () => ({ ok: false as const, codigo, mensaje: 'mensaje de la base' })),
    });
    const r = await llamar(deps, CREAR);
    expect(r.estado).toBe(estado);
    if (codigo === 'XX000' || codigo === '42501') expect(r.texto).not.toContain('de la base');
  });

  it('un error inesperado no filtra detalles', async () => {
    const deps = falsas({
      crear: vi.fn(async () => {
        throw new Error(INTEGRIDAD);
      }),
    });
    const r = await llamar(deps, CREAR);
    expect(r.estado).toBe(500);
    expect(r.texto).not.toContain('SECRETO');
  });
});

describe('verificar', () => {
  it('consulta a Wompi y confirma con esos datos', async () => {
    const deps = falsas();
    const r = await llamar(deps, VERIFICAR);
    expect(r.cuerpo).toEqual({ estado: 'aprobado' });
    expect(deps.estado).toHaveBeenCalledWith('bueno', ORG, REF);
    expect(deps.obtener).toHaveBeenCalledWith(`https://sandbox.wompi.co/v1/transactions/${TX.id}`);
    expect(deps.confirmar).toHaveBeenCalledWith({
      referencia: REF,
      wompiId: TX.id,
      estado: 'APPROVED',
      centavos: 17900000,
      moneda: 'COP',
      medio: 'CARD',
      pruebas: true,
    });
  });

  it('otra organizacion: no consulta Wompi', async () => {
    for (const [codigo, estado] of [
      ['42501', 403],
      ['P0002', 404],
    ] as const) {
      const deps = falsas({ estado: vi.fn(async () => ({ ok: false as const, codigo })) });
      expect((await llamar(deps, VERIFICAR)).estado).toBe(estado);
      expect(deps.obtener).not.toHaveBeenCalled();
      expect(deps.confirmar).not.toHaveBeenCalled();
    }
  });

  it('transaccion de otra referencia o inexistente: no confirma', async () => {
    const otra = falsas({
      obtener: vi.fn(async () => ({
        estado: 200,
        cuerpo: { data: { ...TX, reference: 'KUA-otra' } },
      })),
    });
    expect((await llamar(otra, VERIFICAR)).estado).toBe(400);
    const nada = falsas({ obtener: vi.fn(async () => ({ estado: 404, cuerpo: null })) });
    expect((await llamar(nada, VERIFICAR)).estado).toBe(404);
    expect(otra.confirmar).not.toHaveBeenCalled();
    expect(nada.confirmar).not.toHaveBeenCalled();
  });

  it('fallo temporal: 503', async () => {
    const deps = falsas({ obtener: vi.fn(async () => ({ estado: 500, cuerpo: null })) });
    expect((await llamar(deps, VERIFICAR)).estado).toBe(503);
    const sinBase = falsas({
      confirmar: vi.fn(async () => ({ ok: false as const, codigo: '40P01' })),
    });
    expect((await llamar(sinBase, VERIFICAR)).estado).toBe(503);
  });

  it('datos invalidos', async () => {
    const deps = falsas();
    for (const malo of [{ referencia: 'KUA-1' }, { id: '../x' }, { org_id: 'x' }, { otro: 1 }])
      expect((await llamar(deps, { ...VERIFICAR, ...malo })).estado).toBe(400);
    expect(deps.estado).not.toHaveBeenCalled();
  });
});

describe('eventos', () => {
  it('firma buena: vuelve a consultar y usa solo esa respuesta', async () => {
    const deps = falsas();
    // El aviso dice DECLINED; la consulta dice APPROVED.
    const r = await enviar(deps, aviso(undefined, { ...TX, status: 'DECLINED' }));
    expect(r.estado).toBe(200);
    expect(r.res.headers.get('access-control-allow-origin')).toBeNull();
    expect(deps.confirmar).toHaveBeenCalledWith(
      expect.objectContaining({ estado: 'APPROVED', centavos: 17900000, pruebas: true }),
    );
  });

  it('propiedades en otro orden y en camelCase', async () => {
    const deps = falsas();
    const orden = ['transaction.amount_in_cents', 'transaction.id', 'transaction.status'];
    expect((await enviar(deps, aviso(orden))).estado).toBe(200);
    const camel = { id: TX.id, reference: REF, status: 'APPROVED', amountInCents: 17900000 };
    const props = ['transaction.id', 'transaction.amountInCents'];
    expect((await enviar(deps, aviso(props, camel))).estado).toBe(200);
    expect(deps.confirmar).toHaveBeenCalledTimes(2);
  });

  it('firma mala, propiedad inexistente o cuerpo sin firma: 401 sin consultar', async () => {
    const deps = falsas();
    const bueno = await aviso();
    const inexistente = await aviso(['transaction.id', 'transaction.amountInCents']);
    const prototipo = await aviso(['transaction.constructor']);
    for (const malo of [
      await aviso(undefined, TX, 'test_events_otro'),
      inexistente,
      prototipo,
      { ...bueno, timestamp: 1 },
      { ...bueno, signature: { ...bueno.signature, properties: [] } },
      { ...bueno, signature: undefined },
      { ...bueno, data: { transaction: { ...TX, amount_in_cents: 1 } } },
      [1],
    ]) {
      const r = await enviar(deps, malo);
      expect(r.estado).toBe(401);
      expect(r.texto).not.toContain('SECRETO');
    }
    expect(deps.obtener).not.toHaveBeenCalled();
    expect(deps.confirmar).not.toHaveBeenCalled();
  });

  it('referencia ajena u otro evento: 200 sin hacer nada', async () => {
    const deps = falsas();
    expect((await enviar(deps, aviso(undefined, { ...TX, reference: 'PP-1' }))).estado).toBe(200);
    expect((await enviar(deps, { ...(await aviso()), event: 'nequi_token.updated' })).estado).toBe(
      200,
    );
    expect(deps.obtener).not.toHaveBeenCalled();
    expect(deps.confirmar).not.toHaveBeenCalled();
  });

  it('si la consulta trae una referencia ajena, no confirma', async () => {
    const deps = falsas({
      obtener: vi.fn(async () => ({ estado: 200, cuerpo: { data: { ...TX, reference: 'PP' } } })),
    });
    expect((await enviar(deps, aviso())).estado).toBe(200);
    expect(deps.confirmar).not.toHaveBeenCalled();
  });

  it('fallo temporal: 503 para que Wompi reintente', async () => {
    const casos: Partial<DepsPagos>[] = [
      {
        obtener: vi.fn(async () => {
          throw new Error('red');
        }),
      },
      { obtener: vi.fn(async () => ({ estado: 500, cuerpo: null })) },
      { obtener: vi.fn(async () => ({ estado: 404, cuerpo: null })) },
      { obtener: vi.fn(async () => ({ estado: 200, cuerpo: { data: {} } })) },
      { confirmar: vi.fn(async () => ({ ok: false as const, codigo: '40001' })) },
    ];
    for (const caso of casos) expect((await enviar(falsas(caso), aviso())).estado).toBe(503);
  });

  it('intento inexistente: 200 y queda en el registro, sin datos personales', async () => {
    const registro = vi.spyOn(console, 'error').mockImplementation(() => {});
    const deps = falsas({
      confirmar: vi.fn(async () => ({ ok: false as const, codigo: 'P0002' })),
    });
    expect((await enviar(deps, aviso())).estado).toBe(200);
    expect(registro).toHaveBeenCalledWith(
      `kuadra-pagos: transaccion sin intento (${REF}, ${TX.id}, APPROVED)`,
    );
  });

  it('admite hasta 64 KB y solo POST', async () => {
    const deps = falsas();
    const grande = { ...(await aviso()), relleno: 'x'.repeat(30_000) };
    expect((await enviar(deps, grande)).estado).toBe(200);
    expect((await enviar(deps, { ...(await aviso()), relleno: 'x'.repeat(70_000) })).estado).toBe(
      400,
    );
    expect((await llamar(deps, null, {}, '/eventos', 'GET')).estado).toBe(405);
  });
});
