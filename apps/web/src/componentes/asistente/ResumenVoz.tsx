import { Icono } from '../../ui';

/** Lo que se va a guardar, en grande, antes de confirmar. Sigue lo que se corrija en la hoja. */
export function ResumenVoz({ partes, avisos }: { partes: string[]; avisos: string[] }) {
  return (
    <div className="voz-resumen">
      <p className="voz-resumen__texto" data-testid="resumen-voz">
        {/* «$ 5.000» no se parte en dos renglones. */}
        {partes
          .filter(Boolean)
          .map((p) => p.replace(/\$\s/, '$\u00a0'))
          .join(' · ')}
      </p>
      {avisos.map((a) => (
        <p key={a} className="banner voz-resumen__aviso" role="alert">
          <Icono id="alert" />
          <span>{a}</span>
        </p>
      ))}
    </div>
  );
}
