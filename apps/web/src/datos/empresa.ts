/** Reglas de la empresa (`organizaciones.config`): se guardan solo las claves que cambiaste. */
import type { OrgConfig } from './tipos';

export interface FormEmpresa {
  nombre: string;
  minutos: string;
  topeGasto: string;
  arqueoCiego: boolean;
  fotoObligatoria: boolean;
  cobradorCrea: boolean;
  bancos: string;
}

export const BANCOS_POR_DEFECTO = ['Nequi', 'Daviplata', 'Bancolombia', 'Bre-B'];

export function formEmpresa(nombre: string, c: OrgConfig): FormEmpresa {
  return {
    nombre,
    minutos: String(c.ventana_anulacion_min ?? 10),
    topeGasto: typeof c.tope_gasto_diario === 'number' ? String(c.tope_gasto_diario) : '',
    arqueoCiego: c.arqueo_ciego === true,
    fotoObligatoria: c.foto_comprobante_obligatoria === true,
    cobradorCrea: c.cobrador_crea_creditos === true,
    bancos: (c.bancos ?? BANCOS_POR_DEFECTO).join('\n'),
  };
}

export const listaBancos = (texto: string) => [
  ...new Set(
    texto
      .split(/[\n,]/)
      .map((b) => b.trim())
      .filter(Boolean),
  ),
];

/**
 * Aplica sobre la configuración recién leída solo lo que esta pantalla cambió: conserva las claves
 * que no maneja y no pisa lo que otra persona editó mientras tanto.
 */
export function fusionarEmpresa(
  antes: FormEmpresa,
  ahora: FormEmpresa,
  fresca: { nombre: string; config: OrgConfig },
): { nombre: string; config: OrgConfig } {
  const config: OrgConfig = { ...fresca.config };
  if (ahora.minutos !== antes.minutos) config.ventana_anulacion_min = Number(ahora.minutos);
  if (ahora.topeGasto !== antes.topeGasto) {
    if (ahora.topeGasto === '') delete config.tope_gasto_diario;
    else config.tope_gasto_diario = Number(ahora.topeGasto);
  }
  if (ahora.arqueoCiego !== antes.arqueoCiego) config.arqueo_ciego = ahora.arqueoCiego;
  if (ahora.fotoObligatoria !== antes.fotoObligatoria) {
    config.foto_comprobante_obligatoria = ahora.fotoObligatoria;
  }
  if (ahora.cobradorCrea !== antes.cobradorCrea) config.cobrador_crea_creditos = ahora.cobradorCrea;
  if (ahora.bancos !== antes.bancos) config.bancos = listaBancos(ahora.bancos);
  return {
    nombre: ahora.nombre.trim() !== antes.nombre ? ahora.nombre.trim() : fresca.nombre,
    config,
  };
}
