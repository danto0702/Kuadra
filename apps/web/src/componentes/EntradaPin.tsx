import { TecladoNumerico } from '../ui';

export const LARGO_PIN = 6;

/** PIN de 6 dígitos: puntos (los dígitos nunca se muestran) y teclado numérico propio. */
export function EntradaPin({
  valor,
  onCambio,
  onCompleto,
  onEnter,
  etiqueta = 'PIN',
  deshabilitado = false,
}: {
  valor: string;
  onCambio(v: string): void;
  onCompleto?(v: string): void;
  onEnter?(): void;
  etiqueta?: string;
  deshabilitado?: boolean;
}) {
  function agregar(d: string) {
    if (deshabilitado || valor.length >= LARGO_PIN) return;
    const nuevo = valor + d;
    onCambio(nuevo);
    if (nuevo.length === LARGO_PIN) onCompleto?.(nuevo);
  }
  return (
    <div className="pin">
      <p className="pin__etiqueta" id="pin-etiqueta">
        {etiqueta}
      </p>
      <div className="pin__puntos" role="img" aria-labelledby="pin-etiqueta">
        {Array.from({ length: LARGO_PIN }, (_, i) => (
          <span key={i} className={`pin__punto ${i < valor.length ? 'pin__punto--lleno' : ''}`} />
        ))}
      </div>
      <p className="solo-lectores" role="status">
        {valor.length} de {LARGO_PIN} dígitos
      </p>
      <TecladoNumerico
        onDigito={agregar}
        onBorrar={() => onCambio(valor.slice(0, -1))}
        onEnter={onEnter}
      />
    </div>
  );
}
