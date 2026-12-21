import { aB64, deB64 } from './cripto';

/**
 * Biometría opcional con WebAuthn (autenticador de plataforma + extensión PRF).
 * Todo con detección de funciones: si el navegador no lo soporta, la opción se oculta.
 */
export async function soportaBiometria(): Promise<boolean> {
  try {
    if (typeof window === 'undefined' || !window.isSecureContext) return false;
    if (!('PublicKeyCredential' in window) || !navigator.credentials) return false;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

function aleatorio(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)));
}

interface ResultadoPrf {
  prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } };
}

/** Crea la credencial y devuelve la salida PRF. null si el dispositivo no soporta PRF. */
export async function registrarBiometria(
  usuario: string,
): Promise<{ id_credencial: string; sal_prf: string; prf: Uint8Array<ArrayBuffer> } | null> {
  try {
    const salPrf = aleatorio(32);
    const cred = (await navigator.credentials.create({
      publicKey: {
        rp: { name: 'Kuadra de PascalIA', id: location.hostname },
        user: { id: aleatorio(16), name: usuario, displayName: usuario },
        challenge: aleatorio(32),
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        extensions: { prf: { eval: { first: salPrf } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    if (!cred) return null;
    const ext = cred.getClientExtensionResults() as ResultadoPrf;
    const salida = ext.prf?.results?.first;
    if (!salida && ext.prf?.enabled) {
      // Algunos autenticadores solo entregan el PRF al autenticar.
      return await evaluar(aB64(new Uint8Array(cred.rawId)), aB64(salPrf));
    }
    if (!salida) return null;
    return {
      id_credencial: aB64(new Uint8Array(cred.rawId)),
      sal_prf: aB64(salPrf),
      prf: new Uint8Array(salida.slice(0)),
    };
  } catch {
    return null;
  }
}

async function evaluar(idCredencial: string, salPrf: string) {
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: aleatorio(32),
      allowCredentials: [{ type: 'public-key', id: deB64(idCredencial) }],
      userVerification: 'required',
      extensions: {
        prf: { eval: { first: deB64(salPrf) } },
      } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  const salida = (cred?.getClientExtensionResults() as ResultadoPrf | undefined)?.prf?.results
    ?.first;
  if (!salida) return null;
  return { id_credencial: idCredencial, sal_prf: salPrf, prf: new Uint8Array(salida.slice(0)) };
}

/** Pide la huella/rostro y devuelve la salida PRF para abrir la llave. null si se cancela o falla. */
export async function leerPrf(
  idCredencial: string,
  salPrf: string,
): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const r = await evaluar(idCredencial, salPrf);
    return r?.prf ?? null;
  } catch {
    return null;
  }
}
