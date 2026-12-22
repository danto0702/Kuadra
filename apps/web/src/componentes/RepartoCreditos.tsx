import { pesosTxt } from '../datos/formato';
import type { CreditoFila } from '../datos/ruta';
import { Boton, CampoTexto } from '../ui';

/**
 * Cómo se reparte un cobro entre los créditos del cliente. Con `onEscribir` son campos (oficina);
 * si no, botones para cambiar cada abono o dejarlo todo en uno (calle).
 */
export function RepartoCreditos({
  creditos,
  etiquetas,
  reparto,
  bloqueado,
  onEscribir,
  onCambiar,
  onSolo,
}: {
  creditos: readonly CreditoFila[];
  etiquetas: ReadonlyMap<string, string>;
  reparto: Record<string, number>;
  bloqueado?: boolean;
  onEscribir?(creditoId: string, monto: number): void;
  onCambiar?(creditoId: string): void;
  onSolo?(creditoId: string): void;
}) {
  return (
    <fieldset className="reparto" data-testid="reparto">
      <legend className="campo__etiqueta">Reparto entre créditos</legend>
      {creditos.map((c) => {
        const id = c.credito.id;
        const nombre = etiquetas.get(id) ?? 'crédito';
        const debe = `Debe ${pesosTxt(c.saldo)}${c.porCobrarHoy ? ' · cuota por cobrar' : ''}`;
        if (onEscribir) {
          return (
            <CampoTexto
              key={id}
              etiqueta={`Abono al ${nombre}`}
              ayuda={debe}
              inputMode="numeric"
              autoComplete="off"
              disabled={bloqueado}
              value={reparto[id] ? String(reparto[id]) : ''}
              onChange={(e) =>
                onEscribir(id, Math.min(Number(e.target.value.replace(/\D/g, '')), c.saldo))
              }
            />
          );
        }
        return (
          <div key={id} className="reparto__fila" data-testid="reparto-fila">
            <p>
              <span className="reparto__nombre">{nombre}</span>
              <span className="pagina__apoyo">{debe}</span>
            </p>
            <strong className="cifra">{pesosTxt(reparto[id] ?? 0)}</strong>
            <div className="ficha__acciones">
              <Boton
                variante="secundario"
                aria-label={`Cambiar abono al ${nombre}`}
                onClick={() => onCambiar?.(id)}
              >
                Cambiar
              </Boton>
              <Boton
                variante="fantasma"
                aria-label={`Abonar solo al ${nombre}`}
                onClick={() => onSolo?.(id)}
              >
                Solo este
              </Boton>
            </div>
          </div>
        );
      })}
    </fieldset>
  );
}
