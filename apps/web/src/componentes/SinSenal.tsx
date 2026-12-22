import { Icono } from '../ui';

export function SinSenal({ para }: { para: string }) {
  return (
    <p className="banner" role="status">
      <Icono id="wifi-off" />
      <span>Sin señal. Para {para} necesitas conexión.</span>
    </p>
  );
}

export function AvisoError({ texto }: { texto: string | null }) {
  return texto ? (
    <p className="campo__error" role="alert">
      {texto}
    </p>
  ) : null;
}
