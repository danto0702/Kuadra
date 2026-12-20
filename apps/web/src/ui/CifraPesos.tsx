import { formatearPesos } from '@kuadra/dominio';
import type { Pesos } from '@kuadra/dominio';

export function CifraPesos({ valor, className }: { valor: Pesos; className?: string }) {
  return (
    <span className={['cifra', className].filter(Boolean).join(' ')}>{formatearPesos(valor)}</span>
  );
}
