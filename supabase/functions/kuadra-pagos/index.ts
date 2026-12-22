// Edge Function kuadra-pagos (verify_jwt = false; crear y verificar validan el JWT con getUser y los
// avisos de Wompi, su firma): pago en linea de la suscripcion.
// Archivos que necesita al desplegar: index.ts, logica.ts y _compartido/{cors,http,validacion}.ts
// Secretos: KUADRA_WOMPI_PUBLICA, KUADRA_WOMPI_INTEGRIDAD, KUADRA_WOMPI_EVENTOS y KUADRA_ORIGENES.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { origenesPermitidos } from '../_compartido/cors.ts';
import { configurarWompi, manejarPagos, type DepsPagos, type Rpc } from './logica.ts';

const url = Deno.env.get('SUPABASE_URL') ?? '';
const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const servicio = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const opciones = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
};

const admin = createClient(url, servicio, opciones);

type RespuestaRpc = { data: unknown; error: { code?: string; message?: string } | null };

function resultado<T>({ data, error }: RespuestaRpc): Rpc<T> {
  return error
    ? { ok: false, codigo: error.code ?? '', mensaje: error.message }
    : { ok: true, valor: data as T };
}

const deps: DepsPagos = {
  origenes: origenesPermitidos(Deno.env.get('KUADRA_ORIGENES')),
  wompi: configurarWompi(
    Deno.env.get('KUADRA_WOMPI_PUBLICA') ?? '',
    Deno.env.get('KUADRA_WOMPI_INTEGRIDAD') ?? '',
    Deno.env.get('KUADRA_WOMPI_EVENTOS') ?? '',
  ),
  async usuarioDeJwt(jwt) {
    const { data, error } = await admin.auth.getUser(jwt);
    return error || !data.user ? null : { id: data.user.id };
  },
  crear: async (orgId, plan, ciclo, adicionales, actor, pruebas) =>
    resultado(
      await admin.schema('kuadra').rpc('crear_pago_en_linea', {
        p_org_id: orgId,
        p_plan: plan,
        p_ciclo: ciclo,
        p_rutas_adicionales: adicionales,
        p_actor: actor,
        p_pruebas: pruebas,
      }),
    ),
  async estado(jwt, orgId, referencia) {
    const persona = createClient(url, anon, {
      ...opciones,
      global: { headers: { Authorization: `Bearer ${jwt}` } },
    });
    return resultado(
      await persona
        .schema('kuadra')
        .rpc('estado_pago_en_linea', { p_org_id: orgId, p_referencia: referencia }),
    );
  },
  confirmar: async (d) =>
    resultado(
      await admin.schema('kuadra').rpc('confirmar_pago_en_linea', {
        p_referencia: d.referencia,
        p_wompi_id: d.wompiId,
        p_estado: d.estado,
        p_centavos: d.centavos,
        p_moneda: d.moneda,
        p_medio: d.medio,
        p_pruebas: d.pruebas,
      }),
    ),
  async obtener(direccion) {
    const r = await fetch(direccion, { signal: AbortSignal.timeout(10_000) });
    return { estado: r.status, cuerpo: await r.json().catch(() => null) };
  },
};

Deno.serve((req) => manejarPagos(req, deps));
