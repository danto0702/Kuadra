import { Link } from 'react-router';
import { pesosTxt } from '../datos/formato';
import type { Resumen } from '../datos/plataforma';
import { ETIQUETA_ESTADO } from '../datos/textos';
import type { SoporteVigente } from '../datos/soporte';
import { fechaHora } from '../datos/soporte';
import type { EstadoSuscripcion } from '../datos/suscripcion';
import { Tarjeta } from '../ui';
import { Cargando, useConsulta } from './comunes';

export function PanelResumen() {
  const { datos, error, cargar } = useConsulta<Resumen>('plataforma_resumen');
  const cifra = (etiqueta: string, valor: string | number, a?: string, enlace?: string) => (
    <Tarjeta className="panel__cifra" como="li">
      <span className="pagina__apoyo">{etiqueta}</span>
      <strong className="cifra">{valor}</strong>
      {a ? (
        <Link to={a} className="enlace-plan">
          {enlace ?? `Revisar ${etiqueta.toLowerCase()}`}
        </Link>
      ) : null}
    </Tarjeta>
  );
  return (
    <>
      <h1 className="pagina__titulo">Resumen</h1>
      <Cargando error={error} vacio={!datos} onReintentar={() => void cargar()} />
      {datos ? (
        <>
          <ul className="panel__cifras" aria-label="Indicadores">
            {cifra('Pagos por confirmar', datos.pagos_por_confirmar, '/plataforma/pagos')}
            {datos.en_linea_por_revisar !== undefined
              ? cifra(
                  'En línea por revisar',
                  datos.en_linea_por_revisar,
                  '/plataforma/pagos',
                  'Ver pagos en línea',
                )
              : null}
            {cifra('Solicitudes nuevas', datos.solicitudes_nuevas, '/plataforma/solicitudes')}
            {cifra('Vencen en 7 días', datos.vencen_7_dias)}
            {cifra('Ingreso de este mes', pesosTxt(datos.ingreso_mes))}
            {cifra('Mensual recurrente', pesosTxt(datos.mensual_recurrente))}
          </ul>
          <PermisosDeSoporte />
          <h2 className="mas__subtitulo">Empresas por estado</h2>
          <ul className="panel__cifras" aria-label="Empresas por estado">
            {(Object.keys(ETIQUETA_ESTADO) as EstadoSuscripcion[]).map((e) => (
              <Tarjeta className="panel__cifra" como="li" key={e}>
                <span className="pagina__apoyo">{ETIQUETA_ESTADO[e]}</span>
                <strong className="cifra">{datos.organizaciones[e]}</strong>
              </Tarjeta>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}

/** Si el servidor aún no tiene la función (o falla), no se muestra nada. */
function PermisosDeSoporte() {
  const { datos } = useConsulta<SoporteVigente[]>('plataforma_soporte');
  if (!datos?.length) return null;
  return (
    <Tarjeta className="ficha__bloque" aria-labelledby="res-soporte">
      <h2 id="res-soporte" className="mas__subtitulo">
        Con permiso de soporte ({datos.length})
      </h2>
      <ul className="ficha__lista">
        {datos.map((s) => (
          <li key={s.org_id} className="ficha__fila">
            <Link to={`/plataforma/empresas/${s.org_id}`} className="enlace-plan">
              {s.org_nombre}
            </Link>
            <span className="pagina__apoyo">vence {fechaHora(s.hasta)}</span>
          </li>
        ))}
      </ul>
    </Tarjeta>
  );
}
