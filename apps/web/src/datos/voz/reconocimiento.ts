/**
 * Voz a texto con el reconocimiento del propio teléfono (Web Speech API). Kuadra no graba ni guarda
 * audio; una frase por vez, solo mientras la pantalla que lo pidió está abierta y a la vista.
 */
interface ResultadoVoz {
  isFinal: boolean;
  length: number;
  [i: number]: { transcript: string };
}
interface Reconocedor {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((e: { results: ArrayLike<ResultadoVoz> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type Constructor = new () => Reconocedor;

export type FalloVoz = 'permiso' | 'sin_senal' | 'no_oyo' | 'no_disponible';

export const MENSAJES_VOZ: Record<FalloVoz, string> = {
  permiso:
    'No hay permiso para usar el micrófono. Actívalo en los ajustes del navegador o escribe la frase.',
  sin_senal:
    'El reconocimiento de voz de este teléfono necesita señal. Escribe la frase (también sirve el dictado del teclado).',
  no_oyo: 'No alcancé a oírte. Acerca el teléfono e inténtalo de nuevo, o escribe la frase.',
  no_disponible:
    'Este teléfono o navegador no convierte voz en texto aquí. Escribe la frase (también sirve el dictado del teclado).',
};

/** Tope de escucha desde que el micrófono abre; y de espera total (incluye pedir permiso). */
export const TOPE_ESCUCHA_MS = 12_000;
export const TOPE_TOTAL_MS = 30_000;

function constructor(): Constructor | null {
  const w = window as unknown as {
    SpeechRecognition?: Constructor;
    webkitSpeechRecognition?: Constructor;
  };
  if (window.isSecureContext === false) return null;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const vozDisponible = () => constructor() !== null;

export interface Escucha {
  /** Termina de oír y entrega lo entendido. */
  detener(): void;
  /** Suelta el micrófono sin avisar nada. */
  cancelar(): void;
}

export function escuchar(alo: {
  onParcial(texto: string): void;
  onFinal(alternativas: string[]): void;
  onFallo(fallo: FalloVoz): void;
}): Escucha | null {
  const Voz = constructor();
  if (!Voz) return null;
  let r: Reconocedor;
  let hecho = false;
  let parcial = '';
  let tope: number | undefined;
  const limpiar = () => {
    window.clearTimeout(tope);
    window.clearTimeout(total);
    document.removeEventListener('visibilitychange', alOcultar);
    window.removeEventListener('pagehide', alSalir);
  };
  const terminar = (entregar?: () => void) => {
    if (hecho) return;
    hecho = true;
    limpiar();
    r.onresult = r.onerror = r.onend = r.onstart = null;
    try {
      r.abort();
    } catch {
      /* ya estaba cerrado */
    }
    entregar?.();
  };
  const alSalir = () => terminar(() => alo.onFallo('no_oyo'));
  const alOcultar = () => {
    if (document.visibilityState === 'hidden') alSalir();
  };
  const cerrarConLoOido = () =>
    terminar(() => (parcial ? alo.onFinal([parcial]) : alo.onFallo('no_oyo')));
  const total = window.setTimeout(cerrarConLoOido, TOPE_TOTAL_MS);
  try {
    r = new Voz();
    r.lang = 'es-CO';
    r.continuous = false;
    r.interimResults = true;
    r.maxAlternatives = 3;
    r.onstart = () => {
      tope = window.setTimeout(cerrarConLoOido, TOPE_ESCUCHA_MS);
    };
    r.onresult = (e) => {
      const partes = Array.from(e.results);
      const unir = (k: number) =>
        partes
          .map((p) => (p[k] ?? p[0])?.transcript ?? '')
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
      parcial = unir(0);
      if (partes.length === 0 || !partes.every((p) => p.isFinal)) {
        alo.onParcial(parcial);
        return;
      }
      const n = Math.max(...partes.map((p) => p.length));
      const alternativas = [...new Set(Array.from({ length: n }, (_, k) => unir(k)))].filter(
        Boolean,
      );
      terminar(() => (alternativas.length ? alo.onFinal(alternativas) : alo.onFallo('no_oyo')));
    };
    r.onerror = (e) => {
      const fallo: FalloVoz =
        e.error === 'not-allowed'
          ? 'permiso'
          : e.error === 'network'
            ? 'sin_senal'
            : e.error === 'no-speech' || e.error === 'aborted'
              ? 'no_oyo'
              : 'no_disponible';
      terminar(() => alo.onFallo(fallo));
    };
    r.onend = cerrarConLoOido;
    document.addEventListener('visibilitychange', alOcultar);
    window.addEventListener('pagehide', alSalir);
    r.start();
  } catch {
    hecho = true;
    limpiar();
    return null;
  }
  return {
    detener: () => {
      try {
        r.stop();
      } catch {
        cerrarConLoOido();
      }
    },
    cancelar: () => terminar(),
  };
}
