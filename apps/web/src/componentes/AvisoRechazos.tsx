import { useLiveQuery } from 'dexie-react-hooks';
import { rechazosSinVer, useApp } from '../app/contexto';
import type { FilaRuta } from '../datos/ruta';
import { pesosTxt } from '../datos/formato';
import { Boton, Icono, Tarjeta } from '../ui';

/** Pagos que la oficina rechazó: motivo y saldo que volvió a deber el cliente. */
export function AvisoRechazos({ filas }: { filas: readonly FilaRuta[] }) {
  const { db } = useApp();
  const rechazos = useLiveQuery(() => rechazosSinVer(db), [db]);
  if (!rechazos?.length) return null;

  async function visto(id: string) {
    const vistos = (await db.leerMeta<string[]>('rechazos_vistos')) ?? [];
    await db.guardarMeta('rechazos_vistos', [...vistos, id]);
  }

  return (
    <Tarjeta className="ficha__bloque" aria-labelledby="rechazos-verificacion">
      <h2 id="rechazos-verificacion" className="mas__subtitulo">
        Pagos rechazados en verificación
      </h2>
      <ul className="ficha__lista">
        {rechazos.map((r) => {
          const fila = filas.find((f) => f.cliente.id === r.cliente_id);
          const nombre = fila ? fila.cliente.apodo || fila.cliente.nombre : 'Cliente';
          return (
            <li key={r.id} className="ficha__fila ficha__fila--alerta" role="alert">
              <span>
                <Icono id="alert" tamano={18} /> {nombre}: se rechazó el pago de {pesosTxt(r.monto)}
                {r.referencia ? ` (ref. ${r.referencia})` : ''}. Motivo: {r.motivo}.
                {fila ? ` El saldo volvió: ahora debe ${pesosTxt(fila.saldoTotal)}.` : ''}
              </span>
              <Boton variante="secundario" onClick={() => void visto(r.id)}>
                Entendido
              </Boton>
            </li>
          );
        })}
      </ul>
    </Tarjeta>
  );
}
