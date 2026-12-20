import { Icono } from './Icono';

export type EstadoCobro = 'cobrado' | 'por-verificar' | 'mora' | 'parcial';

const CONFIG: Record<EstadoCobro, { texto: string; icono: string }> = {
  cobrado: { texto: 'Cobrado', icono: 'check' },
  'por-verificar': { texto: 'Por verificar', icono: 'clock' },
  mora: { texto: 'En mora', icono: 'alert' },
  parcial: { texto: 'Parcial', icono: 'dash' },
};

/** Estado de dinero: siempre color, icono y texto (nunca solo color). */
export function InsigniaEstado({ estado }: { estado: EstadoCobro }) {
  const { texto, icono } = CONFIG[estado];
  return (
    <span className={`insignia insignia--${estado}`}>
      <Icono id={icono} tamano={16} />
      <span>{texto}</span>
    </span>
  );
}
