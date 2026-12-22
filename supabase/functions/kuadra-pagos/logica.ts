// Logica pura de kuadra-pagos (sin APIs de Deno): las dependencias se inyectan desde index.ts.
// Contrato: docs/SUSCRIPCIONES.md. Nunca se registran llaves, tokens ni el cuerpo del aviso.
import { evaluarCors } from '../_compartido/cors.ts';
import { error, leerJson, responder } from '../_compartido/http.ts';
import { esObjeto, esUuid } from '../_compartido/validacion.ts';

export type ConfigWompi = {
  publica: string;
  integridad: string;
  eventos: string;
  pruebas: boolean;
  api: string;
};

const AMBIENTES = [
  {
    pruebas: false,
    publica: 'pub_prod_',
    integridad: 'prod_integrity_',
    eventos: 'prod_events_',
    api: 'https://production.wompi.co/v1',
  },
  {
    pruebas: true,
    publica: 'pub_test_',
    integridad: 'test_integrity_',
    eventos: 'test_events_',
    api: 'https://sandbox.wompi.co/v1',
  },
];

/** null si falta alguna llave o no son las tres del mismo ambiente. */
export function configurarWompi(
  publica: string,
  integridad: string,
  eventos: string,
): ConfigWompi | null {
  const a = AMBIENTES.find(
    (x) =>
      publica.startsWith(x.publica) &&
      integridad.startsWith(x.integridad) &&
      eventos.startsWith(x.eventos),
  );
  return a ? { publica, integridad, eventos, pruebas: a.pruebas, api: a.api } : null;
}

/** Resultado de una RPC: si falla, `codigo` es el SQLSTATE. */
export type Rpc<T> = { ok: true; valor: T } | { ok: false; codigo: string; mensaje?: string };

export type Intento = { referencia: string; monto: number; vence: string };
export type Confirmacion = { estado: string; motivo: string | null; org_id: string };

export type DatosConfirmacion = {
  referencia: string;
  wompiId: string;
  estado: string;
  centavos: number;
  moneda: string;
  medio: string;
  pruebas: boolean;
};

export type DepsPagos = {
  origenes: string[];
  wompi: ConfigWompi | null;
  usuarioDeJwt(jwt: string): Promise<{ id: string } | null>;
  /** crear_pago_en_linea (service_role). */
  crear(
    orgId: string,
    plan: string,
    ciclo: string,
    adicionales: number,
    actor: string,
    pruebas: boolean,
  ): Promise<Rpc<Intento>>;
  /** estado_pago_en_linea con el JWT de la persona. */
  estado(
    jwt: string,
    orgId: string,
    referencia: string,
  ): Promise<Rpc<{ estado: string; monto: number }>>;
  /** confirmar_pago_en_linea (service_role). */
  confirmar(datos: DatosConfirmacion): Promise<Rpc<Confirmacion>>;
  /** GET a la API de Wompi. Lanza si no hay respuesta. */
  obtener(url: string): Promise<{ estado: number; cuerpo: unknown }>;
};

type Transaccion = Omit<DatosConfirmacion, 'pruebas'>;
type Cabeceras = Record<string, string>;

const RE_REFERENCIA = /^KUA-[0-9a-f]{32}$/;
const RE_TRANSACCION = /^[A-Za-z0-9_-]{1,100}$/;
const RE_CHECKSUM = /^[0-9a-f]{64}$/i;
const MAX_EVENTO = 64 * 1024;

export async function sha256Hex(texto: string): Promise<string> {
  const resumen = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(resumen), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Firma de integridad del Web Checkout. */
export function firmaIntegridad(
  referencia: string,
  centavos: number,
  vence: string,
  secreto: string,
): Promise<string> {
  return sha256Hex(`${referencia}${centavos}COP${vence}${secreto}`);
}

/** Comparacion en tiempo constante (longitud publica: 64). */
function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Valida signature.checksum: valores de signature.properties (dentro de data) + timestamp + secreto. */
export async function firmaEventoValida(evento: unknown, secreto: string): Promise<boolean> {
  if (!esObjeto(evento) || !esObjeto(evento.signature) || !esObjeto(evento.data)) return false;
  const { properties, checksum } = evento.signature;
  const marca = evento.timestamp;
  if (!Array.isArray(properties) || properties.length === 0 || properties.length > 20) return false;
  if (typeof checksum !== 'string' || !RE_CHECKSUM.test(checksum)) return false;
  if (typeof marca !== 'number' && typeof marca !== 'string') return false;
  let cadena = '';
  for (const ruta of properties) {
    if (typeof ruta !== 'string') return false;
    let v: unknown = evento.data;
    for (const parte of ruta.split('.')) {
      if (!esObjeto(v) || !Object.hasOwn(v, parte)) return false;
      v = v[parte];
    }
    if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') return false;
    cadena += String(v);
  }
  return iguales(await sha256Hex(`${cadena}${marca}${secreto}`), checksum.toLowerCase());
}

/** null: Wompi no la conoce. Lanza si la respuesta no sirve (fallo temporal). */
async function consultarTransaccion(
  deps: DepsPagos,
  wompi: ConfigWompi,
  id: string,
): Promise<Transaccion | null> {
  const r = await deps.obtener(`${wompi.api}/transactions/${encodeURIComponent(id)}`);
  if (r.estado === 404) return null;
  const t = r.estado === 200 && esObjeto(r.cuerpo) ? r.cuerpo.data : null;
  if (
    !esObjeto(t) ||
    t.id !== id ||
    typeof t.reference !== 'string' ||
    typeof t.status !== 'string' ||
    !Number.isSafeInteger(t.amount_in_cents) ||
    typeof t.currency !== 'string'
  )
    throw new Error('wompi');
  return {
    referencia: t.reference,
    wompiId: id,
    estado: t.status,
    centavos: t.amount_in_cents as number,
    moneda: t.currency,
    medio: typeof t.payment_method_type === 'string' ? t.payment_method_type : '',
  };
}

export async function manejarPagos(req: Request, deps: DepsPagos): Promise<Response> {
  // El aviso de Wompi es de servidor a servidor: sin CORS.
  if (new URL(req.url).pathname.replace(/\/+$/, '').endsWith('/eventos')) return eventos(req, deps);

  const cors = evaluarCors(req.headers.get('origin'), deps.origenes);
  const ch = cors.cabeceras;
  if (!cors.permitido) return error(403, 'origen_no_permitido', 'Origen no permitido.', ch);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: ch });
  if (req.method !== 'POST')
    return error(405, 'metodo_no_permitido', 'Use POST.', { ...ch, Allow: 'POST, OPTIONS' });

  const cuerpo = await leerJson(req);
  if (!cuerpo.ok) return error(400, 'solicitud_invalida', cuerpo.mensaje, ch);
  if (!esObjeto(cuerpo.valor)) return invalida(ch);
  const o = cuerpo.valor;

  try {
    switch (o.accion) {
      case 'disponible':
        return responder(
          200,
          { disponible: deps.wompi !== null, pruebas: deps.wompi?.pruebas ?? false },
          ch,
        );
      case 'crear':
        return await crear(req, deps, o, ch);
      case 'verificar':
        return await verificar(req, deps, o, ch);
      default:
        return invalida(ch);
    }
  } catch {
    return error(500, 'interno', 'Error interno.', ch);
  }
}

function invalida(ch: Cabeceras): Response {
  return error(400, 'solicitud_invalida', 'Solicitud no valida.', ch);
}

function soloClaves(o: Record<string, unknown>, claves: string[]): boolean {
  return Object.keys(o).every((k) => k === 'accion' || claves.includes(k));
}

function noDisponible(ch: Cabeceras): Response {
  return error(409, 'no_disponible', 'El pago en línea no está disponible.', ch);
}

function temporal(ch: Cabeceras = {}): Response {
  return error(503, 'temporal', 'No se pudo confirmar ahora. Intenta de nuevo.', ch);
}

async function sesion(
  req: Request,
  deps: DepsPagos,
): Promise<{ jwt: string; actor: string } | null> {
  const jwt = /^Bearer (.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  const usuario = jwt ? await deps.usuarioDeJwt(jwt) : null;
  return jwt && usuario ? { jwt, actor: usuario.id } : null;
}

function sinSesion(ch: Cabeceras): Response {
  return error(401, 'no_autenticado', 'Inicia sesión.', ch);
}

/** Los mensajes de estos codigos son propios (para la persona); los demas no se reenvian. */
function falloRpc(r: { codigo: string; mensaje?: string }, ch: Cabeceras): Response {
  const m = (porDefecto: string) => r.mensaje || porDefecto;
  switch (r.codigo) {
    case '42501':
      return error(403, 'prohibido', 'No tienes permiso para esta accion.', ch);
    case '22023':
      return error(400, 'solicitud_invalida', 'Revisa el plan y el ciclo.', ch);
    case '55000':
      return error(409, 'no_aplica', m('No se puede pagar en línea.'), ch);
    case 'KU403':
      return error(409, 'limite_rutas', m('Las rutas activas no caben en ese plan.'), ch);
    case '54000':
      return error(429, 'demasiados_intentos', m('Demasiados intentos.'), ch);
    case 'P0002':
      return error(404, 'no_encontrado', 'Pago no encontrado.', ch);
    default:
      return error(500, 'interno', 'Error interno.', ch);
  }
}

async function crear(
  req: Request,
  deps: DepsPagos,
  o: Record<string, unknown>,
  ch: Cabeceras,
): Promise<Response> {
  const s = await sesion(req, deps);
  if (!s) return sinSesion(ch);
  const adicionales = o.rutas_adicionales ?? 0;
  if (
    !soloClaves(o, ['org_id', 'plan', 'ciclo', 'rutas_adicionales']) ||
    !esUuid(o.org_id) ||
    typeof o.plan !== 'string' ||
    !/^[a-z0-9_]{2,30}$/.test(o.plan) ||
    (o.ciclo !== 'mensual' && o.ciclo !== 'anual') ||
    !Number.isInteger(adicionales) ||
    (adicionales as number) < 0 ||
    (adicionales as number) > 500
  )
    return invalida(ch);
  if (!deps.wompi) return noDisponible(ch);
  // La vuelta del pago va al origen (ya validado por CORS) que hace la peticion.
  const origen = req.headers.get('origin');
  if (!origen) return error(403, 'origen_no_permitido', 'Origen no permitido.', ch);

  const r = await deps.crear(
    o.org_id,
    o.plan,
    o.ciclo,
    adicionales as number,
    s.actor,
    deps.wompi.pruebas,
  );
  if (!r.ok) return falloRpc(r, ch);
  const { referencia, monto } = r.valor;
  const centavos = monto * 100;
  const vence = new Date(r.valor.vence).toISOString();
  const q = new URLSearchParams({
    'public-key': deps.wompi.publica,
    currency: 'COP',
    'amount-in-cents': String(centavos),
    reference: referencia,
    'expiration-time': vence,
    'redirect-url': `${origen}/plan?pago=${referencia}`,
    'signature:integrity': await firmaIntegridad(
      referencia,
      centavos,
      vence,
      deps.wompi.integridad,
    ),
  });
  return responder(200, { url: `https://checkout.wompi.co/p/?${q}`, referencia, monto }, ch);
}

async function verificar(
  req: Request,
  deps: DepsPagos,
  o: Record<string, unknown>,
  ch: Cabeceras,
): Promise<Response> {
  const s = await sesion(req, deps);
  if (!s) return sinSesion(ch);
  if (
    !soloClaves(o, ['org_id', 'referencia', 'id']) ||
    !esUuid(o.org_id) ||
    typeof o.referencia !== 'string' ||
    !RE_REFERENCIA.test(o.referencia) ||
    typeof o.id !== 'string' ||
    !RE_TRANSACCION.test(o.id)
  )
    return invalida(ch);
  if (!deps.wompi) return noDisponible(ch);
  const intento = await deps.estado(s.jwt, o.org_id, o.referencia);
  if (!intento.ok) return falloRpc(intento, ch);

  let t: Transaccion | null;
  try {
    t = await consultarTransaccion(deps, deps.wompi, o.id);
  } catch {
    return temporal(ch);
  }
  if (!t) return error(404, 'no_encontrado', 'Wompi no encontró esa transacción.', ch);
  if (t.referencia !== o.referencia)
    return error(400, 'referencia_distinta', 'La transacción no corresponde a este pago.', ch);
  const r = await deps.confirmar({ ...t, pruebas: deps.wompi.pruebas });
  if (!r.ok) return temporal(ch);
  return responder(200, { estado: r.valor.estado }, ch);
}

async function eventos(req: Request, deps: DepsPagos): Promise<Response> {
  if (req.method !== 'POST')
    return error(405, 'metodo_no_permitido', 'Use POST.', { Allow: 'POST' });
  const wompi = deps.wompi;
  if (!wompi) return temporal();
  const cuerpo = await leerJson(req, MAX_EVENTO);
  if (!cuerpo.ok) return error(400, 'solicitud_invalida', cuerpo.mensaje);
  const evento = cuerpo.valor;
  if (!(await firmaEventoValida(evento, wompi.eventos)))
    return error(401, 'firma_invalida', 'Firma no valida.');

  const e = evento as Record<string, unknown> & { data: Record<string, unknown> };
  const previa = e.data.transaction;
  if (
    e.event !== 'transaction.updated' ||
    !esObjeto(previa) ||
    typeof previa.reference !== 'string' ||
    !previa.reference.startsWith('KUA-') ||
    typeof previa.id !== 'string' ||
    !RE_TRANSACCION.test(previa.id)
  )
    return responder(200, { ok: true });

  try {
    // Del aviso solo se toma el id: todo lo demas sale de consultar la transaccion.
    const t = await consultarTransaccion(deps, wompi, previa.id);
    if (!t) return temporal();
    if (!t.referencia.startsWith('KUA-')) return responder(200, { ok: true });
    const r = await deps.confirmar({ ...t, pruebas: wompi.pruebas });
    if (!r.ok) {
      if (r.codigo !== 'P0002') return temporal();
      console.error(
        `kuadra-pagos: transaccion sin intento (${t.referencia}, ${t.wompiId}, ${t.estado})`,
      );
      return responder(200, { ok: true });
    }
    return responder(200, { ok: true });
  } catch {
    return temporal();
  }
}
