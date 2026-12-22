/**
 * Configuración de las páginas públicas. No importa nada de la app para que /planes no descargue
 * la sesión, la base local ni Supabase. Los valores del proyecto son públicos por diseño y son los
 * mismos de `datos/apiSupabase.ts` (lo comprueba una prueba).
 */
export const URL_SUPABASE =
  import.meta.env.VITE_SUPABASE_URL ?? 'https://dfzoqenxvpqkzkuakmli.supabase.co';
export const CLAVE_PUBLICABLE =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_G5iw4LT4fX6uzHxmOskAjw_nvNqffbe';

/** Versión de los documentos en `public/` (política de datos y términos). */
export const VERSION_POLITICA = '1.0';
export const VERSION_TERMINOS = '1.0';

export interface Contacto {
  correo: string;
  whatsapp: string;
}

/** Canal del responsable (el mismo de los documentos legales). */
export const CONTACTO: Contacto = { correo: 'contacto@pascalia.lat', whatsapp: '573123885012' };

/** Número para wa.me: solo dígitos, con 57 si es un celular colombiano sin indicativo. */
export function numeroWhatsApp(texto: string): string {
  const d = texto.replace(/\D/g, '');
  return d.length === 10 && d.startsWith('3') ? `57${d}` : d;
}

export function enlaceWhatsApp(numero: string, mensaje?: string): string {
  const base = `https://wa.me/${numeroWhatsApp(numero)}`;
  return mensaje ? `${base}?text=${encodeURIComponent(mensaje)}` : base;
}
