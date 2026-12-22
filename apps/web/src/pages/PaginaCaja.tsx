import { useState } from 'react';
import { useApp } from '../app/contexto';
import { esGestion } from '../app/destinos';
import { useRuta } from '../app/useRuta';
import { CajaCobrador } from '../componentes/caja/CajaCobrador';
import { PanelCajas } from '../componentes/caja/PanelCajas';
import { Boton } from '../ui';

/** El cobrador ve su caja; administrador y supervisor, el panel de todas las rutas. */
export function PaginaCaja() {
  const { contexto, perfil } = useApp();
  const { caja } = useRuta();
  const [mia, setMia] = useState(false);
  if (!esGestion(contexto?.rol)) return <CajaCobrador />;
  // Quien administra y además cobra su propia ruta puede precerrar su caja.
  const cobra = !!caja && caja.cobrador_id === perfil?.id;
  if (mia && cobra) {
    return (
      <>
        <Boton variante="secundario" onClick={() => setMia(false)}>
          Volver al panel
        </Boton>
        <CajaCobrador />
      </>
    );
  }
  return <PanelCajas onMiCaja={cobra ? () => setMia(true) : undefined} />;
}
