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
  leerTokens,
  reenvolverConPin,
} from './cripto';
import { claseCuenta } from './cuenta';
import type { ClaseCuenta } from './cuenta';
import type { Boveda, RegistroBoveda } from './cripto';

export const MAX_INTENTOS_PIN = 5;
/** Errores de «Tu PIN actual» (app abierta) antes de bloquear. */
export const MAX_FALLOS_PIN_ABIERTA = 3;
/** Respuestas con las que el servidor dice que la sesión ya no sirve (no es red ni caída). */
const SESION_RECHAZADA = [400, 401, 403];
export const INACTIVIDAD_MIN_DEFECTO = 5;
export const VERSION_TERMINOS = '1.0';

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

export class ErrorSesionExistente extends Error {
  constructor() {
    super('Ya hay una sesión guardada en este teléfono. Recarga la página.');
    this.name = 'ErrorSesionExistente';
  }
}

/** Al reconectar se entró con la cuenta de otra persona. */
export class ErrorPerfilDistinto extends Error {
  constructor() {
    super('Esa cuenta es de otra persona. Entra con la tuya: en este teléfono no se cambió nada.');
    this.name = 'ErrorPerfilDistinto';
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
  /** Sal de la sesión que abrió esta pestaña; sobrevive al bloqueo (ver `sigueVigente`). */
  private sal: string | null = null;
  /** Tokens renovados mientras la app estaba bloqueada: se vuelven a cifrar al desbloquear. */
  private tokensVolatiles: Tokens | null = null;
  private fallosPinAbierta = 0;
  /** Al desbloquear, el servidor rechazó la sesión guardada (no por falta de red). */
  sesionRechazada = false;
  /** El servidor confirmó que la sesión guardada sirve. */
  sesionAceptada = false;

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
    this.db.abrirCifrado(boveda.llaveLocal);
    try {
      await this.db.transaction('rw', this.db.tables, async () => {
        // Nunca sobre una sesión guardada (p. ej. otra pestaña): habría registros sin enviar.
        if ((await this.db.sesion.count()) > 0) throw new ErrorSesionExistente();
        // Restos cifrados con otra llave serían ilegibles.
        await Promise.all(this.db.tables.map((t) => t.clear()));
        await this.db.sesion.put(boveda.registro);
        if (aceptacion) await this.db.guardarMeta('aceptacion', aceptacion);
      });
    } catch (err) {
      this.db.cerrarCifrado();
      throw err;
    }
    this.boveda = boveda;
    this.sal = boveda.registro.sal;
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
        await this.db.sesion.update('actual', { intentos_fallidos: 0 });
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
      await this.db.sesion.update('actual', { intentos_fallidos: intentos });
      throw new ErrorPinConIntentos(MAX_INTENTOS_PIN - intentos);
    }
  }

  private async activar(boveda: Boveda): Promise<void> {
    this.db.abrirCifrado(boveda.llaveLocal);
    try {
      await this.db.cifrarPendientes();
    } catch (err) {
      this.db.cerrarCifrado();
      throw err;
    }
    const renovados = this.tokensVolatiles;
    this.tokensVolatiles = null;
    this.boveda = boveda;
    this.sal = boveda.registro.sal;
    this.fallosPinAbierta = 0;
    if (renovados) {
      boveda.tokens = renovados;
      this.escucharTokens();
      await this.guardarTokens(renovados);
    }
    this.escucharTokens();
    await this.presentarSesion(boveda.tokens);
  }

  /**
   * Entrega los tokens a la API. Nunca impide abrir la app: sin red se reintenta al sincronizar y
   * una sesión rechazada solo se anota (`sesionRechazada`) para pedir que se reconecte.
   */
  private async presentarSesion(tokens: Tokens): Promise<boolean> {
    this.sesionRechazada = false;
    this.sesionAceptada = false;
    try {
      await this.api.establecerSesion(tokens);
      this.sesionAceptada = true;
      return true;
    } catch (err) {
      if (!(err instanceof ErrorApi)) throw err;
      this.sesionRechazada = SESION_RECHAZADA.includes(err.estado);
      return false;
    }
  }

  private escucharTokens() {
    this.cancelarOyente?.();
    this.cancelarOyente = this.api.alCambiarTokens((t) => void this.guardarTokens(t));
  }

  /** Las escrituras del registro van una detrás de otra; un fallo no detiene las siguientes. */
  private enCola<T>(tarea: () => Promise<T>): Promise<T> {
    const hecho = this.cola.then(tarea);
    this.cola = hecho.then(
      () => undefined,
      () => undefined,
    );
    return hecho;
  }

  /**
   * Cambia solo estos campos del registro guardado, si sigue siendo la misma sesión. Es atómico:
   * no pisa lo que otra pestaña haya escrito (p. ej. el PIN nuevo).
   */
  private async cambiarRegistro(
    sal: string,
    cambios: (actual: RegistroBoveda) => RegistroBoveda,
  ): Promise<RegistroBoveda | null> {
    return this.db.transaction('rw', this.db.sesion, async () => {
      const actual = await this.registro();
      if (!actual || actual.sal !== sal) return null;
      const nuevo = cambios(actual);
      await this.db.sesion.put(nuevo);
      if (this.boveda?.registro.sal === sal) this.boveda.registro = nuevo;
      return nuevo;
    });
  }

  /** Cifra y guarda tokens renovados. */
  guardarTokens(tokens: Tokens): Promise<void> {
    return this.enCola(async () => {
      const b = this.boveda;
      if (!b) {
        // Bloqueada: la llave no está en memoria; se guarda en RAM hasta el próximo desbloqueo.
        this.tokensVolatiles = tokens;
        return;
      }
      b.tokens = tokens;
      const { iv_datos, datos } = await actualizarTokens(b.registro, b.dek, tokens);
      await this.cambiarRegistro(b.registro.sal, (r) => ({ ...r, iv_datos, datos }));
    });
  }

  // --------------------------------------------------------- PIN y reconexión
  /** Cómo entra esta persona: con usuario y PIN, o con correo (su PIN es solo local). */
  claseCuenta(): ClaseCuenta {
    return claseCuenta((this.tokensVolatiles ?? this.boveda?.tokens)?.access_token);
  }

  /** ¿Este PIN abre el teléfono? No toca el contador del desbloqueo. */
  async verificarPin(pin: string): Promise<boolean> {
    const registro = await this.registro();
    if (!registro) return false;
    try {
      (await abrirBoveda(registro, pin)).llaveLocal.fill(0);
      return true;
    } catch {
      return false;
    }
  }

  /** «Tu PIN actual» con la app abierta. `bloquear`: ya son demasiados errores. */
  async comprobarPinActual(pin: string): Promise<'ok' | 'mal' | 'bloquear'> {
    if (await this.verificarPin(pin)) {
      this.fallosPinAbierta = 0;
      return 'ok';
    }
    this.fallosPinAbierta += 1;
    return this.fallosPinAbierta >= MAX_FALLOS_PIN_ABIERTA ? 'bloquear' : 'mal';
  }

  /** El teléfono pasa a abrirse con `pinNuevo`. Misma llave de datos: no se toca ningún registro. */
  cambiarPinLocal(pinActual: string, pinNuevo: string): Promise<void> {
    return this.enCola(async () => {
      const registro = await this.registro();
      if (!registro) throw new ErrorPinIncorrecto();
      const n = await reenvolverConPin(registro, pinActual, pinNuevo);
      const hecho = await this.cambiarRegistro(registro.sal, (r) => ({
        ...r,
        iv_dek: n.iv_dek,
        dek_pin: n.dek_pin,
        intentos_fallidos: 0,
      }));
      if (!hecho) throw new ErrorSesionExistente();
    });
  }

  /**
   * Abre una sesión nueva en el servidor para la persona de este teléfono, sin guardar nada
   * todavía. Si la cuenta es de otra persona, la cierra y lanza ErrorPerfilDistinto.
   */
  async conectar(entrar: () => Promise<RespuestaAcceso>): Promise<RespuestaAcceso> {
    const registro = await this.registro();
    if (!registro) throw new ErrorPinIncorrecto();
    // Sin oyente: los tokens nuevos no se guardan hasta saber de quién son.
    this.cancelarOyente?.();
    this.cancelarOyente = null;
    try {
      const respuesta = await entrar();
      if (respuesta.perfil.id !== registro.perfil_id) {
        await this.cerrarEnServidor();
        throw new ErrorPerfilDistinto();
      }
      return respuesta;
    } finally {
      if (this.sal !== null) this.escucharTokens();
    }
  }

  /** Guarda en la bóveda la sesión que abrió `conectar`. `inicio` no cambia. */
  async adoptarSesion({ access_token, refresh_token, expires_at }: Tokens): Promise<void> {
    this.sesionRechazada = false;
    await this.guardarTokens({ access_token, refresh_token, expires_at });
  }

  /** Otra pestaña reconectó: toma sus tokens. Verdadero si eran nuevos y sirven. */
  async releerTokens(): Promise<boolean> {
    const b = this.boveda;
    const registro = await this.registro();
    if (!b || !registro || registro.sal !== b.registro.sal) return false;
    const tokens = await leerTokens(registro, b.dek);
    if (tokens.access_token === b.tokens.access_token) return false;
    b.registro = registro;
    b.tokens = tokens;
    return this.presentarSesion(tokens);
  }

  /** ¿Cerraron las sesiones de esta persona después de entrar aquí? Si no se sabe, falso. */
  async sesionRevocada(): Promise<boolean> {
    const registro = await this.registro();
    if (!registro) return false;
    try {
      return await this.api.sesionRevocada(registro.perfil_id, registro.inicio);
    } catch {
      return false;
    }
  }

  /** Bloqueo: olvida las llaves en memoria. Los datos locales siguen cifrados en el teléfono. */
  bloquear(): void {
    this.boveda?.llaveLocal.fill(0);
    this.db.cerrarCifrado();
    // El oyente sigue activo: si el cliente renueva los tokens estando bloqueado, no se pierden.
    this.boveda = null;
  }

  /** Borra TODO lo local: datos, sesión cifrada, aceptaciones y preferencias. */
  async borrarTodo(): Promise<void> {
    this.olvidar();
    await this.db.borrarTodo();
  }

  /** Suelta llaves, tokens y oyente de la sesión de esta pestaña, sin tocar la base. */
  olvidar(): void {
    this.cancelarOyente?.();
    this.cancelarOyente = null;
    this.tokensVolatiles = null;
    this.sal = null;
    this.sesionRechazada = false;
    this.fallosPinAbierta = 0;
    this.bloquear();
  }

  /**
   * Falso si otra pestaña borró o reemplazó la sesión que abrió esta: su llave ya no sirve y sus
   * tokens son de otra persona.
   */
  async sigueVigente(): Promise<boolean> {
    const registro = await this.registro();
    return this.sal === null || registro?.sal === this.sal;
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
    return this.enCola(async () => {
      // Pedir la huella tarda: se envuelve sobre lo que haya guardado ahora.
      const actual = await this.registro();
      if (!actual || actual.sal !== registro.sal) return false;
      const { bio } = await envolverConPrf(actual, pin, r.prf, {
        id_credencial: r.id_credencial,
        sal_prf: r.sal_prf,
      });
      return (await this.cambiarRegistro(actual.sal, (x) => ({ ...x, bio }))) !== null;
    });
  }

  desactivarBiometria(): Promise<void> {
    return this.enCola(async () => {
      const registro = await this.registro();
      if (!registro?.bio) return;
      await this.cambiarRegistro(registro.sal, ({ bio: _bio, ...resto }) => {
        void _bio;
        return resto as RegistroBoveda;
      });
    });
  }

  async tieneBiometria(): Promise<boolean> {
    return Boolean((await this.registro())?.bio);
  }

  async desbloquearConBiometria(): Promise<RegistroBoveda | null> {
    const registro = await this.registro();
    if (!registro?.bio) return null;
    const prf = await leerPrf(registro.bio.id_credencial, registro.bio.sal_prf);
    if (!prf) return null;
    let boveda: Boveda;
    try {
      boveda = await abrirConPrf(registro, prf);
    } catch {
      return null;
    }
    await this.activar(boveda);
    return boveda.registro;
  }
}
