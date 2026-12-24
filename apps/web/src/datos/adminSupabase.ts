import type { SupabaseClient } from '@supabase/supabase-js';
import { ErrorApi } from './api';
import type {
  AccionUsuarios,
  ApiAdmin,
  CambiosCliente,
  CambiosMembresia,
  DatosConfig,
  EstadoInicio,
  PlantillaAdmin,
  RutaAdmin,
  UsoRuta,
} from './admin';
import type { EstadoSoporte } from './soporte';
import type { OrgConfig } from './tipos';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Cliente = SupabaseClient<any, 'kuadra', 'kuadra'>;

interface Respuesta {
  error: { code?: string; message: string } | null;
  status?: number;
  data?: unknown;
  count?: number | null;
}

function revisar<T extends Respuesta>(r: T): T {
  if (r.error) throw new ErrorApi(r.status ?? 0, r.error.message, r.error.code);
  return r;
}

/** Un UPDATE que la RLS no deja pasar no da error: simplemente no toca filas. */
function exigirFila(r: Respuesta): void {
  revisar(r);
  if (!Array.isArray(r.data) || r.data.length === 0) {
    throw new ErrorApi(403, 'No se cambió ningún registro', '42501');
  }
}

export class AdminSupabase implements ApiAdmin {
  constructor(
    private readonly cliente: Cliente,
    private readonly url: string,
    private readonly clave: string,
  ) {}

  async leerSoporte(orgId: string): Promise<EstadoSoporte> {
    const r = revisar(await this.cliente.rpc('soporte_estado', { p_org_id: orgId }));
    return r.data as unknown as EstadoSoporte;
  }

  async autorizarSoporte(orgId: string, motivo: string, horas: number): Promise<void> {
    revisar(
      await this.cliente.rpc('autorizar_soporte', {
        p_org_id: orgId,
        p_motivo: motivo,
        p_horas: horas,
      }),
    );
  }

  async quitarSoporte(concesionId: string): Promise<void> {
    revisar(await this.cliente.rpc('revocar_soporte', { p_concesion_id: concesionId }));
  }

  async leer(orgId: string): Promise<DatosConfig> {
    const de = (tabla: string, columnas: string) =>
      this.cliente.from(tabla).select(columnas).eq('org_id', orgId);
    const [org, rutas, sup, mem, plantillas] = await Promise.all([
      this.cliente.from('organizaciones').select('nombre, config').eq('id', orgId).single(),
      de('rutas', 'id, nombre, cobrador_id, activa').order('nombre'),
      de('ruta_supervisores', 'ruta_id, perfil_id'),
      de(
        'membresias',
        'perfil_id, rol, activo, tope_gasto_diario, tope_credito, perfiles(usuario, nombre, telefono)',
      ),
      de('plantillas_credito', '*').order('nombre'),
    ]);
    [org, rutas, sup, mem, plantillas].forEach(revisar);
    type FilaMembresia = Omit<
      DatosConfig['personas'][number],
      'usuario' | 'nombre' | 'telefono'
    > & {
      perfiles: { usuario: string; nombre: string; telefono: string | null } | null;
    };
    return {
      org: org.data as unknown as DatosConfig['org'],
      rutas: (rutas.data ?? []) as unknown as RutaAdmin[],
      supervisores: (sup.data ?? []) as unknown as DatosConfig['supervisores'],
      personas: ((mem.data ?? []) as unknown as FilaMembresia[])
        .map(({ perfiles, ...m }) => ({
          ...m,
          usuario: perfiles?.usuario ?? '',
          nombre: perfiles?.nombre ?? 'Sin nombre',
          telefono: perfiles?.telefono ?? null,
        }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      plantillas: (plantillas.data ?? []) as unknown as PlantillaAdmin[],
    };
  }

  private contar(tabla: string) {
    return this.cliente.from(tabla).select('id', { count: 'exact', head: true });
  }

  async estadoInicio(orgId: string): Promise<EstadoInicio> {
    const r = await Promise.all([
      this.contar('rutas').eq('org_id', orgId).eq('activa', true),
      this.contar('rutas').eq('org_id', orgId).eq('activa', true).not('cobrador_id', 'is', null),
      this.contar('plantillas_credito').eq('org_id', orgId).eq('activa', true),
      this.contar('clientes').eq('org_id', orgId),
      this.contar('creditos').eq('org_id', orgId),
      this.contar('sesiones_caja').eq('org_id', orgId),
    ]);
    const [ruta, cobrador, plantilla, cliente, credito, caja] = r.map(
      (x) => (revisar(x).count ?? 0) > 0,
    ) as [boolean, boolean, boolean, boolean, boolean, boolean];
    return { ruta, cobrador, plantilla, cliente, credito, caja };
  }

  async usoRuta(rutaId: string): Promise<UsoRuta> {
    const [clientes, creditos, cajas] = await Promise.all([
      this.contar('clientes').eq('ruta_id', rutaId),
      this.contar('creditos').eq('ruta_id', rutaId).eq('estado', 'activo'),
      this.contar('sesiones_caja').eq('ruta_id', rutaId).neq('estado', 'cerrada'),
    ]);
    return {
      clientes: revisar(clientes).count ?? 0,
      creditosActivos: revisar(creditos).count ?? 0,
      cajaAbierta: (revisar(cajas).count ?? 0) > 0,
    };
  }

  async crearRuta(ruta: Parameters<ApiAdmin['crearRuta']>[0]): Promise<void> {
    revisar(
      await this.cliente.from('rutas').upsert(ruta, { onConflict: 'id', ignoreDuplicates: true }),
    );
  }

  async actualizarRuta(id: string, cambios: Parameters<ApiAdmin['actualizarRuta']>[1]) {
    exigirFila(await this.cliente.from('rutas').update(cambios).eq('id', id).select('id'));
  }

  async agregarSupervisor(orgId: string, rutaId: string, perfilId: string): Promise<void> {
    revisar(
      await this.cliente
        .from('ruta_supervisores')
        .upsert(
          { org_id: orgId, ruta_id: rutaId, perfil_id: perfilId },
          { onConflict: 'ruta_id,perfil_id', ignoreDuplicates: true },
        ),
    );
  }

  async quitarSupervisor(rutaId: string, perfilId: string): Promise<void> {
    revisar(
      await this.cliente
        .from('ruta_supervisores')
        .delete()
        .eq('ruta_id', rutaId)
        .eq('perfil_id', perfilId),
    );
  }

  async usuarios(accion: AccionUsuarios): Promise<{ perfil_id?: string; existente?: boolean }> {
    const { data } = await this.cliente.auth.getSession();
    let respuesta: Response;
    try {
      respuesta = await fetch(`${this.url}/functions/v1/kuadra-usuarios`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: this.clave,
          Authorization: `Bearer ${data.session?.access_token ?? ''}`,
        },
        body: JSON.stringify(accion),
      });
    } catch {
      throw new ErrorApi(0, 'Sin conexión');
    }
    const cuerpo = (await respuesta.json().catch(() => ({}))) as Record<string, unknown>;
    if (!respuesta.ok) {
      throw new ErrorApi(
        respuesta.status,
        String(cuerpo.mensaje ?? 'No pudimos completar la acción'),
        String(cuerpo.error ?? ''),
        cuerpo,
      );
    }
    return cuerpo as { perfil_id?: string; existente?: boolean };
  }

  async actualizarMembresia(orgId: string, perfilId: string, cambios: CambiosMembresia) {
    exigirFila(
      await this.cliente
        .from('membresias')
        .update(cambios)
        .eq('org_id', orgId)
        .eq('perfil_id', perfilId)
        .select('id'),
    );
  }

  async crearPlantilla(plantilla: PlantillaAdmin): Promise<void> {
    revisar(
      await this.cliente
        .from('plantillas_credito')
        .upsert(plantilla, { onConflict: 'id', ignoreDuplicates: true }),
    );
  }

  async actualizarPlantilla(id: string, cambios: Parameters<ApiAdmin['actualizarPlantilla']>[1]) {
    exigirFila(
      await this.cliente.from('plantillas_credito').update(cambios).eq('id', id).select('id'),
    );
  }

  async actualizarOrg(orgId: string, cambios: { nombre: string; config: OrgConfig }) {
    exigirFila(
      await this.cliente.from('organizaciones').update(cambios).eq('id', orgId).select('id'),
    );
  }

  async actualizarCliente(id: string, cambios: CambiosCliente): Promise<void> {
    exigirFila(await this.cliente.from('clientes').update(cambios).eq('id', id).select('id'));
  }
}
