import { ORIGEN_CHECKOUT } from '../../datos/pagosEnLinea';

/** Solo se navega al checkout de Wompi: cualquier otra dirección se rechaza. */
export function irAWompi(url: string): boolean {
  if (!url.startsWith(ORIGEN_CHECKOUT)) return false;
  window.location.assign(url);
  return true;
}
