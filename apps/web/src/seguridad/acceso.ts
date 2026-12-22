import { ErrorApi } from '../datos/api';
import type { ApiKuadra } from '../datos/api';
import type { KuadraDB } from '../datos/db';
import { relojSistema } from '../datos/reloj';
import type { Reloj } from '../datos/reloj';
import type { RespuestaAcceso, Tokens } from '../datos/tipos';
import { leerPrf, registrarBiometria } from './biometria';
import {
  abrirBoveda,
  abrirConPrf,
  actualizarTokens,
  crearBoveda,
  envolverConPrf,
  ErrorPinIncorrecto,
} from './cripto';
import type { Boveda, RegistroBoveda } from './cripto';

export const MAX_INTENTOS_PIN = 5;
export const INACTIVIDAD_MIN_DEFECTO = 5;
export const VERSION_TERMINOS = '2026-12-v1';

/** Se superaron los intentos de PIN: se borró todo y hay que entrar con conexión. */
export class ErrorDatosBorrados extends Error {
  constructor() {
    super('Borramos los datos de este teléfono por seguridad. Ingresa de nuevo con conexión.');
    this.name = 'ErrorDatosBorrados';
  }
}

export class ErrorPinConIntentos extends Error {
  readonly restantes: number;
  constructor(restantes: number) {
    super(
      restantes === 1
        ? 'PIN incorrecto. Te queda 1 intento antes de borrar los datos de este teléfono.'
        : `PIN incorrecto. Te quedan ${restantes} intentos antes de borrar los datos de este teléfono.`,
    );
    this.name = 'ErrorPinConIntentos';
    this.restantes = restantes;
  }
}

export interface Aceptacion {
  terminos_en: string;
  mayor_de_18: boolean;
  version: string;
}

export class ServicioAcceso {
  private boveda: Boveda | null = null;
  private cola: Promise<void> = Promise.resolve();
  private cancelarOyente: (() => void) | null = null;
  /** Tokens renovados mientras la app estaba bloqueada: se vuelven a cifrar al desbloquear. */
  private tokensVolatiles: Tokens | null = null;

  constructor(
    private readonly db: KuadraDB,
    private readonly api: ApiKuadra,
    private readonly reloj: Reloj = relojSistema,
  ) {}

  async registro(): Promise<RegistroBoveda | undefined> {
    return (await this.db.sesion.get('actual')) as RegistroBoveda | undefined;
  }

  get desbloqueada(): boolean {
    return this.boveda !== null;
  }

  /** Inicio (ISO) de la sesión local, para comparar con `sesiones_revocadas_en`. */
  async inicioSesion(): Promise<string | undefined> {
    return (await this.registro())?.inicio;
  }

  /** Primer acceso (o acceso tras borrar datos): exige red. */
  async iniciarSesion(
    usuario: string,
    pin: string,
    aceptacion?: Aceptacion,
  ): Promise<RegistroBoveda> {
    const respuesta = await this.api.acceso(usuario.trim().toLowerCase(), pin);
    return this.crearSesionLocal(pin, respuesta, aceptacion);
  }

  /** Cifra en este dispositivo una sesión ya abierta, protegida con un PIN local. */
  async crearSesionLocal(
    pin: string,
    respuesta: RespuestaAcceso,
    aceptacion?: Aceptacion,
  ): Promise<RegistroBoveda> {
    const boveda = await crearBoveda(
      pin,
      {
        access_token: respuesta.access_token,
        refresh_token: respuesta.refresh_token,
        expires_at: respuesta.expires_at,
      },
      {
        usuario: respuesta.perfil.usuario,
        perfil_id: respuesta.perfil.id,
        nombre: respuesta.perfil.nombre,
      },
      new Date(this.reloj.ahora()).toISOString(),
    );
    await this.db.transaction('rw', [this.db.sesion, this.db.meta], async () => {
      await this.db.sesion.put(boveda.registro);
      if (aceptacion) await this.db.guardarMeta('aceptacion', aceptacion);
    });
    this.boveda = boveda;
    this.escucharTokens();
    return boveda.registro;
  }

  /** Desbloqueo local (funciona sin red): descifrar es la verificación del PIN. */
  async desbloquear(pin: string): Promise<RegistroBoveda> {
    const registro = await this.registro();
    if (!registro) throw new ErrorPinIncorrecto();
    try {
      const boveda = await abrirBoveda(registro, pin);
      if (registro.intentos_fallidos > 0) {
        boveda.registro = { ...registro, intentos_fallidos: 0 };
        await this.db.sesion.put(boveda.registro);
      }
      await this.activar(boveda);
      return boveda.registro;
    } catch (err) {
      if (!(err instanceof ErrorPinIncorrecto)) throw err;
      const intentos = registro.intentos_fallidos + 1;
      if (intentos >= MAX_INTENTOS_PIN) {
        await this.borrarTodo();
        throw new ErrorDatosBorrados();
      }
      await this.db.sesion.put({ ...registro, intentos_fallidos: intentos });
      throw new ErrorPinConIntentos(MAX_INTENTOS_PIN - intentos);
    }
  }

  private async activar(boveda: Boveda): Promise<void> {
    const renovados = this.tokensVolatiles;
    this.tokensVolatiles = null;
    this.boveda = boveda;
    if (renovados) {
      boveda.tokens = renovados;
      this.escucharTokens();
      await this.guardarTokens(renovados);
    }
    this.escucharTokens();
    try {
      await this.api.establecerSesion(boveda.tokens);
    } catch (err) {
      // Sin red no se puede validar; se reintenta al sincronizar. Otro error = sesión inválida.
      if (!(err instanceof ErrorApi) || err.estado !== 0) throw err;
    }
  }

  private escucharTokens() {
    this.cancelarOyente?.();
    this.cancelarOyente = this.api.alCambiarTokens((t) => void this.guardarTokens(t));
  }

  /** Cifra y guarda tokens renovados. */
  guardarTokens(tokens: Tokens): Promise<void> {
    this.cola = this.cola.then(async () => {
      const b = this.boveda;
      if (!b) {
        // Bloqueada: la llave no está en memoria; se guarda en RAM hasta el próximo desbloqueo.
        this.tokensVolatiles = tokens;
        return;
      }
      const registro = await actualizarTokens(b.registro, b.dek, tokens);
      b.registro = registro;
      b.tokens = tokens;
      await this.db.sesion.put(registro);
    });
    return this.cola;
  }

  /** Bloqueo: olvida las llaves en memoria. Los datos locales siguen en el teléfono. */
  bloquear(): void {
    // El oyente sigue activo: si el cliente renueva los tokens estando bloqueado, no se pierden.
    this.boveda = null;
  }

  /** Borra TODO lo local: datos, sesión cifrada, aceptaciones y preferencias. */
  async borrarTodo(): Promise<void> {
    this.cancelarOyente?.();
    this.cancelarOyente = null;
    this.tokensVolatiles = null;
    this.bloquear();
    await this.db.borrarTodo();
  }

  /** Cierra la sesión en el servidor (si hay red) sin tocar lo local. */
  async cerrarEnServidor(): Promise<void> {
    await this.api.cerrarSesion().catch(() => undefined);
  }

  async cerrarSesionYBorrar(): Promise<void> {
    await this.cerrarEnServidor();
    await this.borrarTodo();
  }

  // ---------------------------------------------------------------- biometría
  async activarBiometria(pin: string): Promise<boolean> {
    const registro = await this.registro();
    if (!registro) return false;
    const r = await registrarBiometria(registro.usuario);
    if (!r) return false;
    const nuevo = await envolverConPrf(registro, pin, r.prf, {
      id_credencial: r.id_credencial,
      sal_prf: r.sal_prf,
    });
    await this.db.sesion.put(nuevo);
    if (this.boveda) this.boveda.registro = nuevo;
    return true;
  }

  async desactivarBiometria(): Promise<void> {
    const registro = await this.registro();
    if (!registro?.bio) return;
    const { bio: _bio, ...resto } = registro;
    void _bio;
    await this.db.sesion.put(resto as RegistroBoveda);
  }

  async tieneBiometria(): Promise<boolean> {
    return Boolean((await this.registro())?.bio);
  }

  async desbloquearConBiometria(): Promise<RegistroBoveda | null> {
    const registro = await this.registro();
    if (!registro?.bio) return null;
    const prf = await leerPrf(registro.bio.id_credencial, registro.bio.sal_prf);
    if (!prf) return null;
    try {
      const boveda = await abrirConPrf(registro, prf);
      await this.activar(boveda);
      return boveda.registro;
    } catch {
      return null;
    }
  }
}
