import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { liveQuery } from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import { ErrorApi } from '../datos/api';
import { PIN_DEMO, USUARIO_DEMO } from '../datos/demo';
import type { KuadraDB } from '../datos/db';
import { ColaDecisiones } from '../datos/decisiones';
import { guardarSuscripcion, haySinSubir } from '../datos/suscripcion';
import { reemplazarEstado, Sincronizador } from '../datos/sync';
import type { EstadoSync } from '../datos/sync';
import type {
  ContextoActivo,
  ContextoOrg,
  OrgConfig,
  Organizacion,
  Rechazo,
  RespuestaAcceso,
  RutaResumen,
} from '../datos/tipos';
import type { Entorno as EntornoDatos } from '../datos/operaciones';
import { ErrorDatosBorrados, ServicioAcceso, VERSION_TERMINOS } from '../seguridad/acceso';
import { cambiarPin, reconectar } from '../seguridad/reconexion';
import type { Credenciales, ResultadoCambio, ResultadoReconexion } from '../seguridad/reconexion';
import { olvidarTutoriales } from '../componentes/tutorial/vistos';
import { desactivarDemo } from './entorno';
import { olvidarPerfil } from './perfiles';
import type { PerfilElegible } from './perfiles';
import type { Entorno } from './entorno';

export type Fase = 'iniciando' | 'acceso' | 'crear-pin' | 'bloqueada' | 'elegir' | 'lista';

export const INACTIVIDAD_MS = 5 * 60_000;

export interface PerfilApp {
  id: string;
  usuario: string;
  nombre: string;
}

interface ValorApp {
  fase: Fase;
  db: KuadraDB;
  api: Entorno['api'];
  demo: boolean;
  acceso: ServicioAcceso;
  sync: Sincronizador;
  /** Decisiones de verificación en espera de envío. */
  cola: ColaDecisiones;
  /** Entorno para las operaciones de datos (cobros, gastos...). */
  entorno: EntornoDatos;
  perfil: PerfilApp | null;
  contexto: ContextoActivo | null;
  opciones: ContextoOrg[];
  /** Mensaje para la pantalla de acceso (p. ej. "se borraron los datos"). */
  aviso: string | null;
  iniciarSesion(usuario: string, pin: string, aceptoTerminos: boolean): Promise<void>;
  entrarDemo(perfil?: PerfilElegible): Promise<void>;
  /** Demostración abierta: vuelve a elegir perfil. `null` si el rol es fijo o no es demostración. */
  cambiarPerfilDemo: (() => Promise<void>) | null;
  /** Acceso con correo (dueños/administradores): después se pide un PIN para este dispositivo. */
  iniciarSesionCorreo(correo: string, contrasena: string): Promise<void>;
  crearPin(pin: string): Promise<void>;
  cancelarPin(): Promise<void>;
  desbloquear(pin: string): Promise<void>;
  desbloquearConBiometria(): Promise<boolean>;
  elegir(org: ContextoOrg, ruta: RutaResumen): Promise<void>;
  recargarOpciones(): Promise<void>;
  cambiarRuta(): Promise<void>;
  /** Administrador de una empresa sin rutas: entra para configurarla. */
  entrarSinRuta(org: ContextoOrg): Promise<void>;
  /** Tras cambiar rutas o reglas: actualiza la ruta elegida y vuelve a descargarla. */
  refrescarContexto(): Promise<void>;
  bloquear(): void;
  /** Cambia el PIN propio (en la cuenta de usuario, también en el servidor). */
  cambiarMiPin(datos: {
    actual: string;
    nuevo: string;
    pinCuenta?: string;
  }): Promise<ResultadoCambio>;
  /** Vuelve a abrir la sesión en el servidor sin tocar los datos del teléfono. */
  reconectarCuenta(credenciales: Credenciales): Promise<ResultadoReconexion>;
  /** Cancela el cambio de ruta y vuelve a la ruta actual. */
  volver(): void;
  cerrarYBorrar(): Promise<void>;
}

const Contexto = createContext<ValorApp | null>(null);

export function useApp(): ValorApp {
  const v = useContext(Contexto);
  if (!v) throw new Error('useApp debe usarse dentro de <ProveedorApp>');
  return v;
}

/** Texto amable para un error de acceso (usuario + PIN). */
export function mensajeAcceso(err: unknown, conCorreo = false): string {
  if (err instanceof ErrorApi) {
    if (err.codigo === 'cuenta_desactivada') {
      return 'Tu cuenta está desactivada. Habla con el administrador.';
    }
    if (err.codigo === 'sin_organizacion') {
      return 'Esta cuenta todavía no está vinculada a ninguna empresa en Kuadra.';
    }
    if (err.codigo === 'solo_plataforma') {
      return 'Tu correo administra la plataforma, pero no tiene una empresa en Kuadra.';
    }
    if (conCorreo && err.estado === 401) return 'Correo o contraseña incorrectos.';
    if (err.estado === 0) return 'Sin conexión. Para entrar por primera vez necesitas internet.';
    if (err.estado === 423) {
      const hasta = (err.detalle as { hasta?: string } | undefined)?.hasta;
      if (hasta) {
        const hora = new Intl.DateTimeFormat('es-CO', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        }).format(new Date(hasta));
        return `Demasiados intentos. Vuelve a intentarlo a las ${hora}.`;
      }
      return 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.';
    }
    if (err.estado === 429)
      return 'Hay demasiados intentos desde esta conexión. Espera unos minutos.';
    if (err.estado === 401) return 'Usuario o PIN incorrecto.';
    return 'No pudimos iniciar sesión. Inténtalo de nuevo en un momento.';
  }
  return err instanceof Error ? err.message : 'Algo salió mal. Inténtalo de nuevo.';
}

const TABLAS_DE_RUTA = [
  'clientes',
  'creditos',
  'cuotas',
  'plantillas',
  'pagos',
  'gastos',
  'novedades',
  'movimientos',
  'outbox',
] as const;

export function ProveedorApp({
  entorno: base,
  inactividadMs = INACTIVIDAD_MS,
  children,
}: {
  entorno: Entorno;
  inactividadMs?: number;
  children: ReactNode;
}) {
  const { db, api, demo, prepararDemo } = base;
  const acceso = useMemo(() => new ServicioAcceso(db, api), [db, api]);
  const [fase, setFase] = useState<Fase>('iniciando');
  const [perfil, setPerfil] = useState<PerfilApp | null>(null);
  const [contexto, setContexto] = useState<ContextoActivo | null>(null);
  const [opciones, setOpciones] = useState<ContextoOrg[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);

  const invalidarRef = useRef<() => void>(() => undefined);
  const sync = useMemo(
    () =>
      new Sincronizador({
        db,
        api,
        alSesionInvalida: () => invalidarRef.current(),
        revocada: () => acceso.sesionRevocada(),
        inicioSesion: () => acceso.inicioSesion(),
      }),
    [db, api, acceso],
  );

  const entorno = useMemo<EntornoDatos>(() => ({ db }), [db]);
  const cola = useMemo(
    () =>
      new ColaDecisiones({
        db,
        api,
        alRechazar: () => void sync.refrescar(),
        detenida: () => sync.detenida,
        alSesionMuerta: () => void sync.sesionMuerta(),
      }),
    [db, api, sync],
  );
  const pendienteCorreo = useRef<RespuestaAcceso | null>(null);

  const borrarYVolver = useCallback(
    async (mensaje: string | null) => {
      // Primero se desmonta lo que lee datos; luego se suelta la llave y se borra.
      flushSync(() => setFase('iniciando'));
      await acceso.borrarTodo();
      sync.conectado();
      if (!demo) olvidarPerfil();
      setContexto(null);
      setPerfil(null);
      setOpciones([]);
      setAviso(mensaje);
      setFase('acceso');
    },
    [acceso, demo, sync],
  );

  useEffect(() => {
    invalidarRef.current = () => {
      void borrarYVolver(
        'Tu sesión se cerró desde el panel o ya no es válida. Por seguridad borramos los datos de este teléfono. Ingresa de nuevo con conexión.',
      );
    };
  }, [borrarYVolver]);

  // Otra pestaña cerró o cambió la sesión: esta suelta la suya y arranca con lo que haya guardado.
  useEffect(() => {
    const revisar = async () => {
      if (await acceso.sigueVigente()) {
        // Otra pestaña reconectó la cuenta: esta toma la sesión nueva.
        if (sync.reconectar && (await acceso.releerTokens())) {
          sync.conectado();
          await sync.sincronizar({ forzar: true, descargar: true });
        }
        return;
      }
      sync.conectado();
      flushSync(() => setFase('iniciando'));
      acceso.olvidar();
      setContexto(null);
      setOpciones([]);
      const reg = await acceso.registro();
      setPerfil(reg ? { id: reg.perfil_id, usuario: reg.usuario, nombre: reg.nombre } : null);
      setFase(reg ? 'bloqueada' : 'acceso');
    };
    const sub = liveQuery(() => db.sesion.get('actual')).subscribe(() => void revisar());
    return () => sub.unsubscribe();
  }, [db, acceso, sync]);

  /** Lo que diga el servidor sobre el plan de la empresa en uso queda en el teléfono. */
  const anotarPlan = useCallback(
    async (lista: ContextoOrg[]) => {
      const actual = await db.leerMeta<ContextoActivo>('contexto');
      const org = lista.find((o) => o.org_id === actual?.org_id);
      if (org) await guardarSuscripcion(db, org.org_id, org.suscripcion);
    },
    [db],
  );

  const cargarOpciones = useCallback(async () => {
    try {
      const lista = await api.mis_contextos();
      setOpciones(lista);
      await anotarPlan(lista);
      return lista;
    } catch (err) {
      if (err instanceof ErrorApi && err.noAutorizado) {
        // Sin red o con el servidor caído no se sabe si la sesión murió: se lanza el error.
        const t = await api.refrescarSesion().catch(() => {
          throw err;
        });
        if (!t) {
          await sync.sesionMuerta();
          return [];
        }
        const lista = await api.mis_contextos();
        setOpciones(lista);
        await anotarPlan(lista);
        return lista;
      }
      throw err;
    }
  }, [api, anotarPlan, sync]);

  const elegir = useCallback(
    async (org: ContextoOrg, ruta: RutaResumen) => {
      const reg = await acceso.registro();
      if (!reg) throw new Error('Tu sesión ya no está disponible. Ingresa de nuevo.');
      const nuevo: ContextoActivo = {
        org_id: org.org_id,
        org_nombre: org.org_nombre,
        ruta_id: ruta.id,
        ruta_nombre: ruta.nombre,
        rol: org.rol,
        perfil_id: reg.perfil_id,
      };
      let datos;
      try {
        datos = await api.descargar_ruta(ruta.id);
      } catch (err) {
        if (err instanceof ErrorApi && err.estado === 0) {
          throw new Error(
            'Sin conexión: para descargar tu ruta por primera vez necesitas internet.',
          );
        }
        throw new Error('No pudimos descargar tu ruta. Inténtalo de nuevo.');
      }
      await db.transaction('rw', db.tablasDeDatos, async () => {
        await Promise.all(TABLAS_DE_RUTA.map((t) => db[t].clear()));
        await db.meta.bulkDelete(['plan_ruta', 'avisos_mapa']);
        await db.guardarMeta('contexto', nuevo);
      });
      await reemplazarEstado(db, datos);
      setContexto(nuevo);
      // Si la app se bloqueó mientras descargaba, se queda bloqueada.
      setFase((f) => (f === 'bloqueada' ? f : 'lista'));
    },
    [acceso, api, db],
  );

  const entrarSinRuta = useCallback(
    async (org: ContextoOrg) => {
      const reg = await acceso.registro();
      if (!reg) throw new Error('Tu sesión ya no está disponible. Ingresa de nuevo.');
      const nuevo: ContextoActivo = {
        org_id: org.org_id,
        org_nombre: org.org_nombre,
        ruta_id: '',
        ruta_nombre: 'Sin ruta',
        rol: org.rol,
        perfil_id: reg.perfil_id,
      };
      await db.transaction('rw', db.tablasDeDatos, async () => {
        await Promise.all(TABLAS_DE_RUTA.map((t) => db[t].clear()));
        await db.meta.bulkDelete([
          'plan_ruta',
          'avisos_mapa',
          'sesion_caja',
          'sesion_cerrada',
          'tope_gasto',
          'ultima_descarga',
          'rechazos',
        ]);
        await db.guardarMeta('contexto', nuevo);
        await db.guardarMeta('org', {
          id: org.org_id,
          nombre: org.org_nombre,
          config: org.config,
          zona_horaria: 'America/Bogota',
        });
        await guardarSuscripcion(db, org.org_id, org.suscripcion);
      });
      setContexto(nuevo);
      setFase((f) => (f === 'bloqueada' ? f : 'lista'));
    },
    [acceso, db],
  );

  const refrescarContexto = useCallback(async () => {
    const actual = await db.leerMeta<ContextoActivo>('contexto');
    if (!actual) return;
    const org = (await cargarOpciones()).find((o) => o.org_id === actual.org_id);
    if (!org) return;
    const ruta = org.rutas.find((r) => r.id === actual.ruta_id);
    if (ruta) {
      const nuevo = { ...actual, org_nombre: org.org_nombre, ruta_nombre: ruta.nombre };
      await db.guardarMeta('contexto', nuevo);
      setContexto(nuevo);
      await sync.descargarFresca();
      return;
    }
    // Cambiar de ruta borra lo local: nunca con registros sin enviar.
    if (await haySinSubir(db)) return;
    if (org.rutas[0]) await elegir(org, org.rutas[0]);
    else await entrarSinRuta(org);
  }, [db, cargarOpciones, sync, elegir, entrarSinRuta]);

  /** Tras entrar o desbloquear: ruta guardada, o elegir (automático si solo hay una). */
  const entrarAlContexto = useCallback(
    async (reg: { perfil_id: string; usuario: string; nombre: string }) => {
      setPerfil({ id: reg.perfil_id, usuario: reg.usuario, nombre: reg.nombre });
      const guardado = await db.leerMeta<ContextoActivo>('contexto');
      if (!acceso.desbloqueada) return;
      if (guardado && guardado.perfil_id === reg.perfil_id) {
        setContexto(guardado);
        setFase('lista');
        // Quizá ya crearon la primera ruta desde otro equipo.
        if (!guardado.ruta_id) void refrescarContexto().catch(() => undefined);
        return;
      }
      setFase('elegir');
      try {
        const lista = await cargarOpciones();
        const rutas = lista.flatMap((o) => o.rutas.map((r) => ({ o, r })));
        if (rutas.length === 1 && rutas[0]) await elegir(rutas[0].o, rutas[0].r);
        else if (rutas.length === 0 && lista.length === 1 && lista[0]?.rol === 'admin') {
          await entrarSinRuta(lista[0]);
        }
      } catch {
        // La pantalla de selección muestra el aviso y permite reintentar.
      }
    },
    [acceso, db, cargarOpciones, elegir, entrarSinRuta, refrescarContexto],
  );

  // Arranque: ¿hay una sesión guardada en este teléfono?
  useEffect(() => {
    let vivo = true;
    void acceso.registro().then((reg) => {
      if (!vivo) return;
      if (reg) {
        setPerfil({ id: reg.perfil_id, usuario: reg.usuario, nombre: reg.nombre });
        setFase('bloqueada');
      } else setFase('acceso');
    });
    return () => {
      vivo = false;
    };
  }, [acceso]);

  const iniciarSesion = useCallback(
    async (usuario: string, pin: string, aceptoTerminos: boolean) => {
      const reg = await acceso.iniciarSesion(
        usuario,
        pin,
        aceptoTerminos
          ? { terminos_en: new Date().toISOString(), mayor_de_18: true, version: VERSION_TERMINOS }
          : undefined,
      );
      setAviso(null);
      await entrarAlContexto(reg);
    },
    [acceso, entrarAlContexto],
  );

  const entrarDemo = useCallback(
    async (elegido?: PerfilElegible) => {
      if (elegido) {
        prepararDemo?.(elegido);
        olvidarTutoriales();
      }
      await iniciarSesion(USUARIO_DEMO, PIN_DEMO, false);
    },
    [iniciarSesion, prepararDemo],
  );
  const cambiarPerfilDemo = useCallback(async () => {
    // Un cobro reciente espera por si se deshace: se envía ya, para que lo vean los otros perfiles.
    await sync.sincronizar({ forzar: true }).catch(() => undefined);
    await acceso.cerrarEnServidor();
    await borrarYVolver(null);
  }, [acceso, borrarYVolver, sync]);

  const iniciarSesionCorreo = useCallback(
    async (correo: string, contrasena: string) => {
      pendienteCorreo.current = await api.accesoCorreo(correo.trim(), contrasena);
      setAviso(null);
      setFase('crear-pin');
    },
    [api],
  );

  const crearPin = useCallback(
    async (pin: string) => {
      const respuesta = pendienteCorreo.current;
      if (!respuesta) {
        setFase('acceso');
        return;
      }
      const reg = await acceso.crearSesionLocal(pin, respuesta, {
        terminos_en: new Date().toISOString(),
        mayor_de_18: true,
        version: VERSION_TERMINOS,
      });
      pendienteCorreo.current = null;
      await entrarAlContexto(reg);
    },
    [acceso, entrarAlContexto],
  );

  const cancelarPin = useCallback(async () => {
    pendienteCorreo.current = null;
    await api.cerrarSesion().catch(() => undefined);
    setFase('acceso');
  }, [api]);

  /** Tras desbloquear: la sesión guardada pudo dejar de servir mientras tanto. */
  const revisarSesion = useCallback(async () => {
    if (acceso.sesionRechazada) await sync.sesionMuerta();
    else if (acceso.sesionAceptada) sync.conectado();
  }, [acceso, sync]);

  const desbloquear = useCallback(
    async (pin: string) => {
      try {
        const reg = await acceso.desbloquear(pin);
        await revisarSesion();
        // Si la revocaron, ya se borró todo.
        if (!acceso.desbloqueada) return;
        await entrarAlContexto(reg);
      } catch (err) {
        if (err instanceof ErrorDatosBorrados) {
          await borrarYVolver(err.message);
          return;
        }
        throw err;
      }
    },
    [acceso, entrarAlContexto, borrarYVolver, revisarSesion],
  );

  const desbloquearConBiometria = useCallback(async () => {
    const reg = await acceso.desbloquearConBiometria();
    if (!reg) return false;
    await revisarSesion();
    if (acceso.desbloqueada) await entrarAlContexto(reg);
    return true;
  }, [acceso, entrarAlContexto, revisarSesion]);

  const cambiarMiPin = useCallback(
    async (datos: { actual: string; nuevo: string; pinCuenta?: string }) => {
      const deUsuario = acceso.claseCuenta() === 'usuario';
      // El cambio cierra las sesiones: antes se intenta enviar lo pendiente, sin exigirlo.
      if (deUsuario && (await haySinSubir(db))) {
        await sync.sincronizar({ forzar: true }).catch(() => undefined);
      }
      const reanudar = await sync.suspender();
      let resultado: ResultadoCambio;
      try {
        resultado = await cambiarPin({ acceso, api }, datos);
      } finally {
        reanudar();
      }
      if (resultado.tipo === 'sesion') await sync.sesionMuerta();
      else if (resultado.tipo === 'ok' && deUsuario) {
        if (resultado.conectado) sync.conectado();
        else await sync.sesionMuerta();
        void sync.sincronizar({ forzar: true, descargar: true });
      }
      return resultado;
    },
    [acceso, api, db, sync],
  );

  const reconectarCuenta = useCallback(
    async (credenciales: Credenciales) => {
      const reanudar = await sync.suspender();
      let resultado: ResultadoReconexion;
      try {
        resultado = await reconectar({ acceso, api }, credenciales);
      } finally {
        reanudar();
      }
      if (resultado.tipo === 'revocada') invalidarRef.current();
      else if (resultado.tipo === 'ok') {
        sync.conectado();
        void sync.sincronizar({ forzar: true, descargar: true });
        void cargarOpciones().catch(() => undefined);
      }
      return resultado;
    },
    [acceso, api, sync, cargarOpciones],
  );

  const bloquear = useCallback(() => {
    setFase((f) => (f === 'lista' || f === 'elegir' ? 'bloqueada' : f));
  }, []);

  // La llave se suelta cuando la interfaz con datos ya se desmontó (sus consultas, canceladas).
  useEffect(() => {
    if (fase === 'bloqueada') acceso.bloquear();
  }, [fase, acceso]);

  const cerrarYBorrar = useCallback(async () => {
    desactivarDemo();
    await acceso.cerrarEnServidor();
    await borrarYVolver(null);
  }, [acceso, borrarYVolver]);

  const cambiarRuta = useCallback(async () => {
    const pendientes = await db.outbox.where('estado').equals('pendiente').count();
    if (pendientes > 0) {
      throw new Error(
        'Tienes registros sin enviar. Conéctate para sincronizarlos antes de cambiar de ruta.',
      );
    }
    setFase((f) => (f === 'lista' ? 'elegir' : f));
    await cargarOpciones().catch(() => undefined);
  }, [db, cargarOpciones]);

  // Sincronización automática mientras la app está en uso.
  useEffect(() => {
    if (fase !== 'lista') return;
    const detener = sync.iniciarAutomatico();
    void sync.sincronizar({ descargar: true });
    return detener;
  }, [fase, sync]);

  // Envía las decisiones de verificación vencidas (también las que quedaron antes de recargar).
  useEffect(() => {
    if (fase !== 'lista') return;
    return cola.iniciar();
  }, [fase, cola]);

  // Bloqueo por inactividad (5 min).
  useEffect(() => {
    if (fase !== 'lista') return;
    let ultima = Date.now();
    const marcar = () => {
      ultima = Date.now();
    };
    const revisar = () => {
      if (Date.now() - ultima >= inactividadMs) bloquear();
    };
    const eventos = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
    eventos.forEach((e) => window.addEventListener(e, marcar, { passive: true }));
    const cada = window.setInterval(revisar, Math.min(10_000, Math.max(50, inactividadMs / 4)));
    const alVolver = () => {
      if (document.visibilityState === 'visible') revisar();
    };
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      eventos.forEach((e) => window.removeEventListener(e, marcar));
      window.clearInterval(cada);
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, [fase, inactividadMs, bloquear]);

  const valor: ValorApp = {
    fase,
    db,
    api,
    demo,
    acceso,
    sync,
    cola,
    entorno,
    perfil,
    contexto,
    opciones,
    aviso,
    iniciarSesion,
    entrarDemo,
    cambiarPerfilDemo: prepararDemo ? cambiarPerfilDemo : null,
    iniciarSesionCorreo,
    crearPin,
    cancelarPin,
    desbloquear,
    desbloquearConBiometria,
    elegir,
    recargarOpciones: async () => {
      await cargarOpciones();
    },
    cambiarRuta,
    entrarSinRuta,
    refrescarContexto,
    bloquear,
    cambiarMiPin,
    reconectarCuenta,
    volver: () => {
      if (contexto) setFase('lista');
    },
    cerrarYBorrar,
  };
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

// ------------------------------------------------------------- lecturas vivas
/** La sesión con el servidor murió y hay que volver a conectarla. */
export function useReconectar(): boolean {
  const { sync } = useApp();
  return useSyncExternalStore(
    useCallback((avisar: () => void) => sync.suscribir(avisar), [sync]),
    () => sync.reconectar,
  );
}
/** Estado del envío, para decir con verdad qué pasa con lo recién guardado. */
export function useEstadoSync(): EstadoSync {
  const { sync } = useApp();
  return useSyncExternalStore(
    useCallback((avisar: () => void) => sync.suscribir(avisar), [sync]),
    () => sync.estado,
  );
}
export function useOrg(): Organizacion | undefined {
  const { db } = useApp();
  return useLiveQuery(() => db.leerMeta<Organizacion>('org'), [db]);
}

export function useConfig(): OrgConfig {
  return useOrg()?.config ?? {};
}

export function usePendientes(): { pendientes: number; rechazados: number } {
  const { db } = useApp();
  const r = useLiveQuery(async () => {
    const [pendientes, rechazados, verificacion] = await Promise.all([
      db.outbox.where('estado').equals('pendiente').count(),
      db.outbox.where('estado').equals('rechazado').count(),
      rechazosSinVer(db),
    ]);
    return { pendientes, rechazados: rechazados + verificacion.length };
  }, [db]);
  return r ?? { pendientes: 0, rechazados: 0 };
}

/** Pagos rechazados en verificación que esta persona aún no ha marcado como vistos. */
export async function rechazosSinVer(db: KuadraDB): Promise<Rechazo[]> {
  const [todos, vistos] = await Promise.all([
    db.leerMeta<Rechazo[]>('rechazos'),
    db.leerMeta<string[]>('rechazos_vistos'),
  ]);
  const ya = new Set(vistos ?? []);
  return (todos ?? []).filter((r) => !ya.has(r.id));
}
