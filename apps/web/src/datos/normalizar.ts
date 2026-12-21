/** Minúsculas, sin tildes ni signos, espacios colapsados: para búsquedas locales. */
export function normalizar(texto: string | null | undefined): string {
  if (!texto) return '';
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Documento: solo letras y números (se ignoran puntos, guiones y espacios). */
export function normalizarDocumento(texto: string | null | undefined): string {
  return (texto ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
