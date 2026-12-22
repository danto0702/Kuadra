import { useState } from 'react';
import { urlEnlace } from '../datos/plataforma';
import type { AccionEnlace, Enlace } from '../datos/plataforma';
import { Boton, Hoja, Icono } from '../ui';

export interface EnlaceListo extends Enlace {
  accion: AccionEnlace['accion'];
  persona: string;
  empresa: string;
  telefono?: string;
}

export function mensajeEnlace(e: EnlaceListo, url: string): string {
  return e.accion === 'enlace'
    ? `Hola ${e.persona}, este es tu enlace para activar ${e.empresa} en Kuadra: ${url}\nSirve una sola vez y vence en 72 horas.`
    : `Hola ${e.persona}, este es tu enlace para cambiar la contraseña de ${e.empresa} en Kuadra: ${url}\nSirve una sola vez y vence en 2 horas.`;
}

/** El token se ve una sola vez: solo vive en esta hoja mientras está abierta. */
export function HojaEnlace({ enlace, onCerrar }: { enlace: EnlaceListo; onCerrar(): void }) {
  const url = urlEnlace(window.location.origin, enlace.accion, enlace.token);
  const mensaje = mensajeEnlace(enlace, url);
  const [copiado, setCopiado] = useState<string | null>(null);
  const numero = (enlace.telefono ?? '').replace(/\D/g, '');
  const asunto =
    enlace.accion === 'enlace' ? 'Activa tu empresa en Kuadra' : 'Cambia tu contraseña de Kuadra';

  async function copiar() {
    try {
      await navigator.clipboard.writeText(url);
      setCopiado('Enlace copiado.');
    } catch {
      setCopiado('No pudimos copiarlo: selecciónalo y cópialo a mano.');
    }
  }

  return (
    <Hoja titulo="Enlace listo" onCerrar={onCerrar}>
      <p>
        Envíalo a <strong>{enlace.correo}</strong>. No se guarda: si cierras esta ventana tendrás
        que generar otro (y este deja de servir).
      </p>
      <label className="campo">
        <span className="campo__etiqueta">Enlace</span>
        <textarea
          className="campo__entrada panel__texto"
          rows={3}
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      {copiado ? <p role="status">{copiado}</p> : null}
      <div className="hoja__acciones">
        <Boton onClick={() => void copiar()}>Copiar enlace</Boton>
        <a
          className="boton boton--secundario"
          href={`mailto:${enlace.correo}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(mensaje)}`}
        >
          Abrir correo
        </a>
        {numero ? (
          <a
            className="boton boton--secundario"
            href={`https://wa.me/${numero.length === 10 ? `57${numero}` : numero}?text=${encodeURIComponent(mensaje)}`}
            target="_blank"
            rel="noopener"
          >
            <Icono id="whatsapp" />
            <span>Abrir WhatsApp</span>
          </a>
        ) : null}
      </div>
    </Hoja>
  );
}
