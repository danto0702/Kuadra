import { useState } from 'react';
import { CampoTexto } from '../ui';

export const MIN_CONTRASENA = 10;

/** Mismo límite del servidor: 10 caracteres como mínimo y 72 bytes como máximo. */
export function errorContrasena(valor: string): string | undefined {
  if (valor.length < MIN_CONTRASENA) return `Usa al menos ${MIN_CONTRASENA} caracteres.`;
  if (new TextEncoder().encode(valor).length > 72) return 'Es demasiado larga (máximo 72).';
  return undefined;
}

export function CampoContrasena({
  etiqueta,
  valor,
  onCambio,
  nueva,
  error,
}: {
  etiqueta: string;
  valor: string;
  onCambio: (v: string) => void;
  nueva: boolean;
  error?: string;
}) {
  const [ver, setVer] = useState(false);
  return (
    <div className="clave">
      <CampoTexto
        etiqueta={etiqueta}
        type={ver ? 'text' : 'password'}
        value={valor}
        onChange={(e) => onCambio(e.target.value)}
        autoComplete={nueva ? 'new-password' : 'current-password'}
        autoCapitalize="none"
        spellCheck={false}
        ayuda={nueva ? `Mínimo ${MIN_CONTRASENA} caracteres.` : undefined}
        error={error}
      />
      <button type="button" className="clave__ver" onClick={() => setVer((v) => !v)}>
        {ver ? 'Ocultar contraseña' : 'Mostrar contraseña'}
      </button>
    </div>
  );
}
