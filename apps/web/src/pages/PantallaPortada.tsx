import { useState } from 'react';
import { useApp } from '../app/contexto';
import { leerPerfil, PERFILES } from '../app/perfiles';
import type { PerfilElegible } from '../app/perfiles';
import { Boton, Hoja } from '../ui';
import { PantallaBienvenida } from './PantallaBienvenida';

/** La página principal cuando este dispositivo ya tiene una cuenta: el selector y «Continuar». */
export function PantallaPortada({
  onContinuar,
  onOtraCuenta,
}: {
  onContinuar(): void;
  /** Se llama antes de cerrar la cuenta actual, con el perfil con el que se entrará después. */
  onOtraCuenta(perfil: PerfilElegible): void;
}) {
  const { perfil: persona, cerrarYBorrar } = useApp();
  const [actual] = useState(leerPerfil);
  const [otro, setOtro] = useState<PerfilElegible | null>(null);
  const [borrando, setBorrando] = useState(false);
  const nombre = persona?.nombre ?? 'tu cuenta';

  return (
    <>
      <PantallaBienvenida
        cuenta={{ nombre, perfil: actual, onContinuar }}
        onElegir={(p) => (p === actual ? onContinuar() : setOtro(p))}
      />
      {otro ? (
        <Hoja titulo={`Entrar como ${PERFILES[otro].nombre}`} onCerrar={() => setOtro(null)}>
          <p>
            Este dispositivo tiene abierta la cuenta de <strong>{nombre}</strong>. Si ese es tu
            perfil en ella, continúa con tu PIN.
          </p>
          <p>
            Para entrar con otra cuenta hay que cerrar esta. Se borra lo guardado en este
            dispositivo, y lo que no se haya enviado se pierde.
          </p>
          <div className="hoja__acciones">
            <Boton onClick={onContinuar}>Continuar con mi PIN</Boton>
            <Boton
              variante="peligro"
              cargando={borrando}
              onClick={() => {
                setBorrando(true);
                onOtraCuenta(otro);
                void cerrarYBorrar();
              }}
            >
              Cerrar esta cuenta y entrar con otra
            </Boton>
          </div>
        </Hoja>
      ) : null}
    </>
  );
}
