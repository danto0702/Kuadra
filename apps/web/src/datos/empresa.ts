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
  minutosVisita: string;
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
    minutosVisita: typeof c.minutos_por_visita === 'number' ? String(c.minutos_por_visita) : '',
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

/** '' (sin meta) o un entero de 1 a 240. */
export const minutosVisitaValidos = (texto: string) =>
  texto === '' || (/^\d{1,3}$/.test(texto) && Number(texto) >= 1 && Number(texto) <= 240);

/** Cambia solo la meta de una ruta sobre la configuración recién leída. */
export function conMetaDeRuta(config: OrgConfig, rutaId: string, minutos: string): OrgConfig {
  const rutas = { ...config.minutos_por_visita_rutas };
  if (minutos === '') delete rutas[rutaId];
  else rutas[rutaId] = Number(minutos);
  const salida: OrgConfig = { ...config, minutos_por_visita_rutas: rutas };
  if (Object.keys(rutas).length === 0) delete salida.minutos_por_visita_rutas;
  return salida;
}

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
  if (ahora.minutosVisita !== antes.minutosVisita) {
    if (ahora.minutosVisita === '') delete config.minutos_por_visita;
    else config.minutos_por_visita = Number(ahora.minutosVisita);
  }
  return {
    nombre: ahora.nombre.trim() !== antes.nombre ? ahora.nombre.trim() : fresca.nombre,
    config,
  };
}
