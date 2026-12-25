/** Respuesta hablada con la voz del teléfono. Solo se llama tras un toque de la persona. */
export function hablaDisponible(): boolean {
  return typeof window.speechSynthesis !== 'undefined' && 'SpeechSynthesisUtterance' in window;
}

/** Dice el texto en español. Devuelve false si el teléfono no puede (queda el texto en pantalla). */
export function decir(texto: string): boolean {
  if (!hablaDisponible()) return false;
  try {
    const voces = window.speechSynthesis.getVoices();
    const idioma = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().replace('_', '-');
    const voz =
      voces.find((v) => idioma(v) === 'es-co') ?? voces.find((v) => idioma(v).startsWith('es'));
    // Lista vacía: aún no ha cargado y el teléfono elige con `lang`. Sin español: no se habla.
    if (voces.length > 0 && !voz) return false;
    const u = new SpeechSynthesisUtterance(texto);
    u.lang = voz?.lang ?? 'es-CO';
    if (voz) u.voice = voz;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

export function callar(): void {
  if (hablaDisponible()) window.speechSynthesis.cancel();
}
