/** Pascalbot en /planes: sin sesión, sin base local y sin descargar la app. */
import { useState } from 'react';
import type { Mensaje } from './conversacion';
import { Pascalbot } from './Pascalbot';

export function PascalbotPublico() {
  const [abierto, setAbierto] = useState(false);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  return (
    <Pascalbot
      abierto={abierto}
      onAbrir={() => setAbierto(true)}
      onCerrar={() => setAbierto(false)}
      mensajes={mensajes}
      setMensajes={setMensajes}
      rol={null}
      ruta="/planes"
      onIr={(ruta) => window.location.assign(ruta)}
    />
  );
}
